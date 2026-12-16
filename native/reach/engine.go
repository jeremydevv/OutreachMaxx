package main

import (
	"context"
	"errors"
	"sort"
	"strings"
	"sync"
	"time"
)

type engine struct {
	q           *search
	net         *network
	memo        memo
	parser      extractor
	now         func() time.Time
	emit        func(Event)
	progress    Progress
	unavailable map[string]bool
	emitted     map[string]bool
	counts      map[string]int
	papers      []Reference
	checkpoint  checkpoint
	cursorKey   string
}

func (e *engine) send(kind, stage string, rows []Contact) {
	p := e.progress
	p.Stage = stage
	if kind == "done" && e.progress.Found < e.q.Limit {
		p.Papers = e.papers
	}
	p.CacheHits = int(e.memo.hits.Load())
	p.APIRequests = int(e.net.api.Load())
	p.PageReads = int(e.net.pages.Load())
	p.Persistent = e.memo.store.healthy()
	for s := range e.unavailable {
		p.Unavailable = append(p.Unavailable, s)
	}
	sort.Strings(p.Unavailable)
	e.emit(Event{kind, rows, p})
}
func (e *engine) problem(label string, err error) {
	if err == nil || errors.Is(err, context.Canceled) {
		return
	}
	switch {
	case errors.Is(err, errLimit):
		label += " (rate limited)"
	case errors.Is(err, errBudget):
		e.progress.More = true
		return
	case errors.Is(err, errParser):
		label = "Local evidence reader"
	}
	e.unavailable[label] = true
}
func (e *engine) publish(rows []Contact) bool {
	complete := true
	var found []Contact
	q := e.q
	for _, c := range rows {
		key := digest(strings.ToLower(c.Email))
		if e.emitted[key] {
			continue
		}
		if q.seen[key] {
			e.progress.Skipped++
			e.emitted[key] = true
			continue
		}
		if e.progress.Found >= q.Limit {
			complete = false
			e.progress.More = true
			break
		}
		if c.Score < q.MinScore || anyTerm(clean(strings.Join([]string{c.Name, c.Role, c.Org, c.Area, c.Region, c.Email, c.Source, c.Evidence.Excerpt, c.Evidence.PaperTitle}, " ")), q.excluded) {
			continue
		}
		org := clean(c.Org)
		if q.PerOrg > 0 && e.counts[org] >= q.PerOrg {
			complete = false
			continue
		}
		e.emitted[key] = true
		e.counts[org]++
		e.progress.Found++
		found = append(found, c)
	}
	if len(found) > 0 {
		e.send("contacts", "Checking university pages", found)
	}
	return complete
}

type workResult struct {
	rows    []Contact
	linkErr error
	pageErr error
}

func (e *engine) resolve(ctx context.Context, l lead) workResult {
	var r workResult
	links, err := e.links(ctx, l)
	if err != nil {
		return workResult{linkErr: err}
	}
	for _, link := range links {
		if ctx.Err() != nil {
			return r
		}
		switch {
		case link.Lab && e.q.sources[labs]:
			l.Kind = "lab"
		case !link.Lab && e.q.sources[faculty]:
			l.Kind = "profile"
		case e.q.sources[publications] && l.Title != "":
			l.Kind = "paper"
		default:
			continue
		}
		rows, err := e.page(ctx, l, link.URL)
		if err != nil {
			r.pageErr = err
			if !errors.Is(err, errSource) && !errors.Is(err, errURL) {
				return r
			}
			continue
		}
		if len(rows) > 0 {
			// A second link can supply the same person's evidence.
			return workResult{rows: rows}
		}
	}
	return r
}

// Only the collector mutates the progress, contact and cursor maps. A ready
// slot immediately takes another job. On early completion, cancel and join all
// workers before the owner closes either of the helpers or the local store.
func rolling[J any, R any](parent context.Context, jobs []J, eligible func(J) bool, run func(context.Context, J) R, collect func(R) bool) bool {
	ctx, cancel := context.WithCancel(parent)
	var group sync.WaitGroup
	defer func() { cancel(); group.Wait() }()
	results := make(chan R, 3)
	active := 0
	for len(jobs) > 0 || active > 0 {
		for active < 3 && len(jobs) > 0 && ctx.Err() == nil {
			j := jobs[0]
			jobs = jobs[1:]
			if !eligible(j) {
				continue
			}
			active++
			group.Go(func() { results <- run(ctx, j) })
		}
		if active == 0 {
			return ctx.Err() == nil
		}
		select {
		case <-ctx.Done():
			return false
		case result := <-results:
			active--
			if ctx.Err() != nil {
				return false
			}
			if !collect(result) {
				return active == 0 && len(jobs) == 0
			}
		}
	}
	return ctx.Err() == nil
}

type pageState uint8

const (
	pageComplete pageState = iota
	pageHasGap
	pageStopped
)

// An unavailable university profile need not prevent checking later authors.
// A provider outage, cancellation or a spent allowance stops that index.
func (e *engine) pool(ctx context.Context, people []lead) pageState {
	state := pageComplete
	all := rolling(ctx, people, func(p lead) bool {
		if e.net.remaining.Load() < 0 || (e.q.PerOrg > 0 && e.counts[clean(p.Org)] >= e.q.PerOrg) {
			state = pageStopped
			return false
		}
		return true
	}, e.resolve, func(r workResult) bool {
		if r.linkErr != nil {
			state = pageStopped
			e.problem("Researcher links", r.linkErr)
		}
		if r.pageErr != nil {
			if errors.Is(r.pageErr, errSource) || errors.Is(r.pageErr, errURL) {
				state = max(state, pageHasGap)
			} else {
				state = pageStopped
			}
			e.problem("University pages", r.pageErr)
		}
		e.progress.Checked++
		if !e.publish(r.rows) {
			state = pageStopped
		}
		if e.progress.Found >= e.q.Limit {
			return false
		}
		if e.progress.Checked%4 == 0 {
			e.send("progress", "Checking university pages", nil)
		}
		return true
	})
	if !all {
		if e.progress.Found >= e.q.Limit {
			e.progress.More = true
		}
		return pageStopped
	}
	return state
}

type indexResult struct {
	provider string
	key      string
	index    int
	list     listing
	err      error
}

// A publication can still be useful when an address could not be verified.
// Keep it out of the contact count, automatic approval and draft pipeline.
func (e *engine) notePublication(l lead) {
	if !e.q.sources[publications] || len(e.papers) >= 5 || l.Title == "" || l.PaperURL == "" || l.Name == "" || len(l.Name) > 160 {
		return
	}
	t := clean(l.Title)
	if len(e.q.topics) > 0 && !anyTerm(t, e.q.topics) {
		return
	}
	if len(e.q.keywords) > 0 && !anyTerm(t, e.q.keywords) {
		return
	}
	if e.q.All {
		for _, v := range e.q.keywords {
			if !has(t, v) {
				return
			}
		}
	}
	if anyTerm(clean(l.Title+" "+l.Name+" "+l.Org), e.q.excluded) {
		return
	}
	for _, ref := range e.papers {
		if ref.URL == l.PaperURL || clean(ref.Title) == t {
			return
		}
	}
	e.papers = append(e.papers, Reference{l.Title, l.PaperURL, l.Name, l.Org})
}

func (e *engine) academic(parent context.Context, org string) {
	ctx, cancel := context.WithCancel(parent)
	var producers sync.WaitGroup
	defer func() { cancel(); producers.Wait() }()
	active := map[string]bool{"OpenAlex": true, "Crossref": e.q.sources[publications]}
	used := map[string]bool{}
	// Only this search can move beyond a missed record. A new search must
	// retry that record before the persistent bookmark can advance.
	pastGap := map[string]int{}
	maxPages := 4
	if e.q.Deeper {
		maxPages = 12
	}
	for round := 0; round < maxPages && ctx.Err() == nil && e.net.remaining.Load() >= 0; round++ {
		pending := 0
		next := make(chan indexResult, 2)
		for source, yes := range active {
			if !yes {
				continue
			}
			key := source + ":" + clean(org)
			page := e.checkpoint.Page[key]
			if next, ok := pastGap[key]; ok {
				page = next
			}
			if page < 0 {
				active[source] = false
				continue
			}
			pending++
			producers.Add(1)
			go func() {
				defer producers.Done()
				var r listing
				var err error
				if source == "OpenAlex" {
					r, err = e.openAlex(ctx, org, page)
				} else {
					r, err = e.crossref(ctx, org, page)
				}
				next <- indexResult{source, key, page, r, err}
			}()
		}
		if pending == 0 {
			return
		}
		// Resolve each source as soon as it is ready. Drain the other in-flight
		// provider on an early stop instead of leaving its transport alive.
		for ; pending > 0; pending-- {
			result := <-next
			if ctx.Err() != nil {
				continue
			}
			active[result.provider] = result.list.More
			if result.err != nil {
				e.problem(result.provider, result.err)
				active[result.provider] = false
				continue
			}
			var people []lead
			for _, l := range result.list.People {
				if l.Region != "" && l.Region != "US" && usOnly(e.q) {
					continue
				}
				if len(e.q.targets) > 0 && !anyTerm(clean(l.Name), e.q.targets) {
					continue
				}
				e.notePublication(l)
				id := l.ORCID
				if id == "" {
					id = l.ID
				}
				k := id + "|" + clean(l.Org)
				if used[k] {
					continue
				}
				used[k] = true
				people = append(people, l)
			}
			// Resolve missing identifiers in one provider call. Already
			// identified authors remain usable on a partial API failure.
			hydrateErr := e.completeIDs(ctx, people)
			if hydrateErr != nil {
				e.problem("Researcher IDs", hydrateErr)
			}
			resolved := people[:0]
			for _, p := range people {
				if p.ORCID != "" {
					resolved = append(resolved, p)
				}
			}
			state := e.pool(ctx, resolved)
			_, gap := pastGap[result.key]
			switch {
			case state == pageStopped || hydrateErr != nil:
				active[result.provider] = false
			case gap || state == pageHasGap:
				pastGap[result.key] = result.index + 1
			default:
				e.advance(result.key, result.index, result.list.More)
			}
			if e.progress.Found >= e.q.Limit {
				e.progress.More = e.progress.More || pending > 1 || result.list.More
				return
			}
		}
	}
	if active["OpenAlex"] || active["Crossref"] {
		e.progress.More = true
	}
}
func (e *engine) run(ctx context.Context) {
	e.unavailable = map[string]bool{}
	e.counts = map[string]int{}
	e.emitted = map[string]bool{}
	e.resume()
	e.progress.Deeper = e.q.Deeper
	canExpand := false
	e.send("progress", "Checking saved evidence", nil)
	q := e.q
	for i, org := range q.orgs {
		if ctx.Err() != nil {
			break
		}
		sites := e.selectCampuses(org)
		if len(sites) > 0 {
			e.directories(ctx, sites)
		}
		if ctx.Err() != nil {
			break
		}
		if e.progress.Found >= q.Limit {
			e.progress.More = e.progress.More || i+1 < len(q.orgs) || org == "" || q.sources[publications] || q.sources[labs]
			canExpand = true
			break
		}
		direct := q.sources[faculty] && isUF(org) && placeMatches(q, "Florida Gainesville")
		// A structured directory is inexpensive, but only use it for a matching
		// institution or a broad search whose geography includes that institution.
		regional := q.sources[faculty] && org == "" && placeMatches(q, "Florida Gainesville") && (len(sites) == 0 || sites[0].department == "Psychology")
		if direct || regional && len(sites) == 0 {
			e.send("progress", "Checking the UF directory", nil)
			terms := q.topics
			if len(q.targets) > 0 {
				terms = q.targets
			}
			for _, term := range terms {
				rows, err := e.ifasRows(ctx, term)
				if ctx.Err() != nil {
					break
				}
				if err != nil {
					e.problem("UF directory", err)
					continue
				}
				e.progress.Checked += len(rows)
				e.publish(rows)
				if e.progress.Found >= q.Limit {
					e.progress.More = true
					break
				}
			}
		}
		if ctx.Err() != nil {
			break
		}
		if (direct || regional) && e.progress.Found < q.Limit && (q.PerOrg == 0 || e.counts["university of florida"] < q.PerOrg) {
			e.send("progress", "Checking UF medical faculty", nil)
			rows, err := e.page(ctx, lead{Kind: "scholars", Org: "University of Florida", Region: "Florida"}, "https://universityscholars.med.ufl.edu/com-participating-faculty/")
			if ctx.Err() != nil {
				break
			}
			if err != nil {
				e.problem("UF medical faculty", err)
			} else {
				e.progress.Checked += len(rows)
				e.publish(rows)
			}
		}
		structured := direct || len(sites) > 0 || regional && e.progress.Found > 0
		capped := org != "" && q.PerOrg > 0 && e.counts[clean(org)] >= q.PerOrg
		if direct && q.PerOrg > 0 && e.counts["university of florida"] >= q.PerOrg {
			capped = true
		}
		if structured && !q.Deeper && !capped && !q.sources[publications] && !q.sources[labs] {
			canExpand = true
		}
		if !capped && e.progress.Found < q.Limit && (!structured || q.sources[publications] || q.sources[labs] || q.Deeper && !e.progress.More) {
			e.send("progress", "Looking up researchers", nil)
			// A broad first institution must not consume the allowance for the others.
			remaining := max(e.net.remaining.Load(), 0)
			reserve := remaining - remaining/int32(len(q.orgs)-i)
			e.net.remaining.Add(-reserve)
			e.academic(ctx, org)
			e.net.remaining.Store(max(e.net.remaining.Load(), 0) + reserve)
		}
		if e.progress.Found >= q.Limit {
			e.progress.More = e.progress.More || i+1 < len(q.orgs)
			break
		}
	}
	stage := "complete"
	switch {
	case errors.Is(ctx.Err(), context.Canceled):
		stage = "stopped"
	case ctx.Err() != nil:
		stage = "partial"
		e.unavailable["Time limit"] = true
		e.progress.More = true
	case len(e.unavailable) > 0:
		stage = "partial"
	case e.progress.Found >= q.Limit:
		stage = "target"
	case e.progress.More || e.net.remaining.Load() < 0:
		stage = "budget"
		e.progress.More = true
	}
	e.progress.Exhausted = (stage == "complete" || stage == "target") && !e.progress.More && !canExpand
	e.savePlace()
	e.send("done", stage, nil)
}
