package main

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"
)

// This is a registry of public directory layouts, not a database of contacts.
// None of the hostnames, paths or CSS selectors can be supplied by the renderer.
type layout struct {
	Host      string `json:"host"`
	Card      string `json:"card"`
	Name      string `json:"name"`
	Title     string `json:"title"`
	Interests string `json:"interests"`
}
type campus struct {
	org, department, region, city, path string
	markup                              layout
}

const berkeley = "University of California · Berkeley"

var campuses = []campus{
	{"Northwestern University", "Artificial intelligence", "Illinois", "Evanston", "/research-applications/core-ai-research/faculty.html",
		layout{"www.ai.northwestern.edu", ".person", ".details h4", ".details p.title", ".description p:first-of-type"}},
	{berkeley, "Electrical engineering and computer sciences", "California", "Berkeley", "/Faculty/Lists/faculty.html",
		layout{"www2.eecs.berkeley.edu", ".cc-image-list__item__content", "h3", "p > strong:first-of-type", "p > a"}},
	{"Northwestern University", "Psychology", "Illinois", "Evanston", "/people/faculty/core/",
		layout{"psychology.northwestern.edu", "article.people", ".people-content h3", "p.title", ".people-content p:not(.title)"}},
	{"University of Oregon", "Psychology", "Oregon", "Eugene", "/directory/psychology-faculty",
		layout{"cas.uoregon.edu", ".listing__row", ".views-field-lname", ".views-field-job-title", ".views-field-keywords .field-content"}},
	{"University of Chicago", "Psychology", "Illinois", "Chicago", "/people/faculty",
		layout{"psychology.uchicago.edu", ".calendar-block", "h2.no-tags", ".bio-subtitle", "div.bio-interest"}},
	{"Cornell University", "Computer science", "New York", "Ithaca", "/directory/default.asp",
		layout{"www.cs.cornell.edu", ".directory-card", ".name", ".position-titles", ".item--detail .item-content"}},
}
var subjects = map[string][]string{
	"Artificial intelligence":                      {"artificial intelligence", "ai", "machine learning", "deep learning", "natural language processing", "robotics", "computer vision", "image processing", "neural networks", "data mining", "reinforcement learning"},
	"Electrical engineering and computer sciences": {"computer science", "embedded systems", "electrical engineering", "artificial intelligence", "ai", "robotics", "computational biology", "biosystems", "power and energy", "signal processing", "human computer interaction", "hci", "computer architecture", "operating systems", "integrated circuits", "physical electronics", "cyber physical systems", "microelectronics", "mems", "control systems", "scientific computing"},
	"Psychology":       {"psychology", "psychological", "memory", "adolescent", "adolescence", "cognitive", "cognition", "neuroscience", "sleep", "social behavior", "personality", "behavioral", "behaviour", "mental health", "developmental", "anxiety", "autism", "depression", "language development", "emotion", "brain", "neural development", "circadian", "perception", "attention"},
	"Computer science": {"computer science", "embedded systems", "embedded computing", "hardware", "cybersecurity", "human centered computing", "computing", "robotics", "artificial intelligence", "ai", "machine learning", "computer vision", "systems", "graphics", "computer networks", "programming", "data science", "algorithms", "deep learning", "computer architecture", "human computer interaction", "software engineering", "natural language processing", "databases"},
}

func placeMatches(q *search, place string) bool {
	if len(q.locations) == 0 {
		return true
	}
	region := clean(place + " United States of America US USA")
	for _, loc := range q.locations {
		if has(region, suffix.ReplaceAllString(loc, "")) {
			return true
		}
	}
	return false
}
func (e *engine) selectCampuses(org string) []campus {
	if !e.q.sources[faculty] {
		return nil
	}
	var selected []campus
	for _, site := range campuses {
		if !placeMatches(e.q, site.region+" "+site.city) {
			continue
		}
		if org != "" {
			if clean(org) != clean(site.org) && !(site.org == berkeley && clean(org) == "uc berkeley") {
				continue
			}
		} else if len(e.q.targets) > 0 || !anyTerm(clean(e.q.Topics+" "+e.q.Keywords), subjects[site.department]) {
			continue
		}
		selected = append(selected, site)
	}
	return selected
}

type directorySnapshot struct {
	Extraction *extraction
	CheckedAt  string
}

func (e *engine) catalogPage(ctx context.Context, c campus, index int) ([]Contact, bool, error) {
	addr := "https://" + c.markup.Host + c.path
	if index > 0 {
		addr += fmt.Sprintf("?page=%d", index)
	}
	key := hash("campus-v1", evidenceRevision, addr, c.markup, canonical(e.q.roles))
	snapshot, err := cached(ctx, &e.memo, key, func() (directorySnapshot, time.Duration, error) {
		content, final, err := e.net.get(ctx, addr, true)
		if err != nil {
			return directorySnapshot{}, 0, err
		}
		if final != addr {
			return directorySnapshot{}, 0, errSource
		}
		data, err := e.parser.parse(ctx, page{HTML: string(content), Host: c.markup.Host, Org: c.org, Kind: "campus", Roles: e.q.roles, Layout: &c.markup})
		if err != nil {
			return directorySnapshot{}, 0, err
		}
		duration := freshness
		if len(data.Rows) == 0 {
			duration = 15 * time.Minute
		}
		return directorySnapshot{data, e.now().UTC().Format(time.RFC3339)}, duration, nil
	})
	if err != nil {
		return nil, false, err
	}
	var out []Contact
	who := lead{Kind: "campus", Org: c.org, Region: c.region, City: c.city, Department: c.department}
	for _, r := range snapshot.Extraction.Rows {
		if person, ok := e.match(who, r, addr); ok {
			person.Evidence.CheckedAt = snapshot.CheckedAt
			out = append(out, person)
		}
	}
	rank(out)
	return out, snapshot.Extraction.More, nil
}
func canonical(values []string) string {
	terms := make([]string, 0, len(values))
	for _, v := range values {
		terms = append(terms, clean(v))
	}
	sort.Strings(terms)
	return strings.Join(terms, ",")
}

type catalogJob struct {
	site campus
	page int
}
type catalogResult struct {
	catalogJob
	rows []Contact
	more bool
	err  error
}

// Advance only after a real next-page link. Reconstruct each URL on its
// registered host, never follow arbitrary pagination links from web pages.
func (e *engine) directories(ctx context.Context, sites []campus) {
	var jobs []catalogJob
	for _, site := range sites {
		page := e.checkpoint.Page[site.markup.Host]
		if page >= 0 {
			jobs = append(jobs, catalogJob{site, page})
		}
	}
	if len(jobs) == 0 {
		return
	}
	e.send("progress", "Checking faculty directories", nil)
	maxPages := 1
	if e.q.Deeper {
		maxPages = 4
	}
	// One small department page often has no matches for a specific specialty.
	// Follow confirmed pagination while there is room in the requested batch.
	scoped := len(e.q.orgs) == 1 && e.q.orgs[0] != ""
	if scoped {
		if e.q.Deeper {
			maxPages = 8
		} else {
			maxPages = 4
		}
	}
	for step := 0; step < maxPages && len(jobs) > 0 && ctx.Err() == nil; step++ {
		var next []catalogJob
		var pendingReview []catalogResult
		finishPage := func(r catalogResult, complete bool) {
			if complete {
				e.advance(r.site.markup.Host, r.page, r.more)
			}
			if r.more && (e.q.PerOrg == 0 || e.counts[clean(r.site.org)] < e.q.PerOrg) {
				next = append(next, catalogJob{r.site, r.page + 1})
			}
		}
		before := e.progress.Skipped
		all := rolling(ctx, jobs, func(catalogJob) bool { return true }, func(ctx context.Context, job catalogJob) catalogResult {
			rows, more, err := e.catalogPage(ctx, job.site, job.page)
			return catalogResult{job, rows, more, err}
		}, func(r catalogResult) bool {
			if r.err != nil {
				e.problem(r.site.org, r.err)
				return true
			}
			// Offer a wider search only for a department that actually responded.
			// The displayed name comes from our fixed directory registry.
			if scoped && len(sites) == 1 && !anyTerm(clean(r.site.department), e.q.topics) && len(e.q.targets) == 0 {
				e.progress.Department = r.site.department
			}
			e.progress.Checked += len(r.rows)
			// A faster directory must not crowd out confirmed matches already in
			// flight. Stream the attributable rows now, then fill any remaining
			// slots from this group. Do not move a cursor past unreturned people.
			var verified, review []Contact
			for _, person := range r.rows {
				if person.Evidence.EmailConfirmed && person.Evidence.RoleConfirmed {
					verified = append(verified, person)
				} else {
					review = append(review, person)
				}
			}
			complete := e.publish(verified)
			if complete && len(review) > 0 {
				r.rows = review
				pendingReview = append(pendingReview, r)
			} else {
				finishPage(r, complete)
			}
			return e.progress.Found < e.q.Limit
		})
		if ctx.Err() != nil {
			return
		}
		for _, r := range pendingReview {
			finishPage(r, e.publish(r.rows))
		}
		if !all || e.progress.Found >= e.q.Limit {
			e.progress.More = e.progress.More || !all || len(next) > 0
			return
		}
		// An interrupted run can end mid-page. Consume its remaining rows before
		// counting the next page against this run's allowance.
		if e.progress.Skipped > before && maxPages < 12 {
			maxPages++
		}
		// A narrow topic may not appear in the first few alphabetical pages.
		// Keep following confirmed pagination when an institution was specified,
		// without relaxing the requested filters or the network request budget.
		if scoped && e.progress.Found == 0 && step+1 == maxPages && maxPages < 9 {
			maxPages++
		}
		jobs = next
	}
	if len(jobs) > 0 {
		e.progress.More = true
	}
}
