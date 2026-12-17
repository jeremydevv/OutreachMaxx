package main

import (
	"context"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"testing"
)

func psychologyQuery(limit int) Query {
	return Query{Topics: "Memory", Roles: "Professors", Locations: "United States", Institution: "University of Chicago", Sources: faculty, Limit: limit}
}
func chicagoCard(id int, topic string) string {
	surname := lastName(id)
	return fmt.Sprintf(`<div class="calendar-block"><h2 class="no-tags">Jordan %s</h2><div class="bio-subtitle">Professor</div><div class="bio-email">j%s@uchicago.edu</div><div class="bio-interest">%s</div></div>`, surname, strings.ToLower(surname), topic)
}
func chicagoPage(index int) string {
	out := chicagoCard(2*index, "Sleep and memory consolidation") + chicagoCard(2*index+1, "Working memory development") + chicagoCard(2*index+15, "Motor control")
	if index < 2 {
		out += `<a rel="next" href="https://invalid.example.org/">Next</a>`
	}
	return out
}
func testUniversity(log *requestLog) testTransport {
	return func(r *http.Request) (*http.Response, error) {
		log.log(r)
		if r.URL.Host != "psychology.uchicago.edu" {
			return nil, errSource
		}
		i, _ := strconv.Atoi(r.URL.Query().Get("page"))
		return markup(chicagoPage(i))
	}
}
func TestPageContinuationAndWorkspaceBoundaries(t *testing.T) {
	store, reopen := localStore(t)
	q := psychologyQuery(1)
	ctx := context.Background()
	search := func() trace {
		t.Helper()
		log := &requestLog{}
		got := runFixture(t, ctx, q, store, testUniversity(log), nil)
		if log.contains("invalid.example.org") {
			t.Fatal("used untrusted pagination URL")
		}
		if got.final.Stage == "partial" {
			t.Fatalf("unexpected failure %+v", got.final)
		}
		store = reopen()
		return got
	}
	a := search()
	if len(a.rows) != 1 || !a.rows[0].Evidence.EmailConfirmed || a.rows[0].Name != "Jordan "+lastName(0) {
		t.Fatalf("first search %+v", a.final)
	}
	q.Seen = []string{digest(a.rows[0].Email)}
	q.Limit = 3
	b := search()
	if len(b.rows) != 3 || b.rows[0].Name != "Jordan "+lastName(1) || b.rows[2].Name != "Jordan "+lastName(3) || b.final.PageReads != 1 || b.final.Skipped != 1 {
		t.Fatalf("mid-page continuation %+v", b.final)
	}
	for _, r := range b.rows {
		q.Seen = append(q.Seen, digest(r.Email))
	}
	c := search()
	if len(c.rows) != 2 || c.rows[0].Name != "Jordan "+lastName(4) || c.final.PageReads != 1 || c.final.Skipped != 4 {
		t.Fatalf("continuation %+v", c.final)
	}
	q.Seen = []string{digest("unrelated@example.edu")}
	q.Limit = 1
	d := search()
	if len(d.rows) != 1 || d.rows[0].Name != a.rows[0].Name || d.final.PageReads != 0 {
		t.Fatal("new workspace skipped an earlier contact")
	}
	q.Seen = []string{digest(a.rows[0].Email)}
	q.Topics = "Motor control"
	e := search()
	if len(e.rows) != 1 || e.rows[0].Name != "Jordan "+lastName(15) || e.final.PageReads != 0 {
		t.Fatal("topic change must re-filter a locally saved card")
	}
	q.Refresh = true
	if search().final.PageReads != 1 {
		t.Fatal("explicit refresh did not bypass cached evidence")
	}
}
func TestDirectoryDoesNotUseAnotherPersonsTopicOrTitle(t *testing.T) {
	q := psychologyQuery(10)
	body := chicagoCard(0, "Attention") + strings.Replace(chicagoCard(1, "Memory"), "Professor", "Graduate student", 1) + chicagoCard(2, "Memory and sleep")
	got := runFixture(t, context.Background(), q, nil, func(*http.Request) (*http.Response, error) { return markup(body) }, nil)
	if len(got.rows) != 1 || got.rows[0].Name != "Jordan "+lastName(2) {
		t.Fatal("mixed personal attributes")
	}
	drift := runFixture(t, context.Background(), q, nil, func(*http.Request) (*http.Response, error) { return markup("<main>Temporary error</main>") }, nil)
	if drift.final.Stage != "partial" || len(drift.final.Unavailable) != 1 {
		t.Fatal("unrecognized markup was treated as no results")
	}
}
func TestResumeDoesNotSkipStoppedPages(t *testing.T) {
	q := psychologyQuery(5)
	db, _ := localStore(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	log := &requestLog{}
	first := runFixture(t, ctx, q, db, testUniversity(log), func(e *engine) {
		emit := e.emit
		e.emit = func(ev Event) {
			emit(ev)
			if ev.Type == "contacts" {
				cancel()
			}
		}
	})
	if first.final.Stage != "stopped" || len(first.rows) != 2 {
		t.Fatalf("stop lost rows %+v", first.final)
	}
	for _, r := range first.rows {
		q.Seen = append(q.Seen, digest(r.Email))
	}
	rest := runFixture(t, context.Background(), q, db, testUniversity(log), nil)
	if rest.final.Skipped != 2 || len(rest.rows) != 4 || rest.rows[0].Name != "Jordan "+lastName(2) || rest.rows[3].Name != "Jordan "+lastName(5) {
		t.Fatalf("resume returned wrong page %+v", rest.final)
	}
}
func TestDirectoryCanFindFirstResultAfterEmptyPages(t *testing.T) {
	q := psychologyQuery(3)
	log := &requestLog{}
	got := runFixture(t, context.Background(), q, nil, func(r *http.Request) (*http.Response, error) {
		log.log(r)
		if r.URL.Query().Get("page") == "2" {
			return markup(chicagoCard(4, "Memory"))
		}
		return markup(chicagoCard(1, "Sleep") + "<a rel=\"next\" href=\"?page=1\">Next</a>")
	}, nil)
	if len(got.rows) != 1 || got.rows[0].Name != "Jordan "+lastName(4) || got.final.PageReads != 3 {
		t.Fatalf("stopped before reaching a match: %+v", got.final)
	}
	if academicTerms("CS, ML, computer science, HCI, AI") != "Computer science, Machine learning, Human computer interaction, Artificial intelligence" {
		t.Fatal("abbreviations were not recognized as subjects")
	}
}

func TestScopedSearchReachesLaterInterestsAndMatchesAcronyms(t *testing.T) {
	q := Query{Topics: "Artificial intelligence", Institution: "Cornell University", Sources: faculty, Roles: "Professor", Limit: 5}
	card := func(name, email, interests string) string {
		return fmt.Sprintf(`<div class="directory-card"><div class="name">%s</div><div class="position-titles">Professor</div><a href="mailto:%s@cornell.edu">Email</a><div class="item--detail"><span class="item-content">%s</span></div></div>`, name, email, interests)
	}
	store, reopen := localStore(t)
	rt := func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "www.cs.cornell.edu" {
			t.Errorf("unexpected source %s", r.URL.Host)
			return nil, errSource
		}
		if r.URL.Query().Get("page") != "5" {
			return markup(card("Jordan Reed", "ai", "Software engineering") + `<a rel="next" href="?page=1">Next</a>`)
		}
		return markup(card("Mina Lake", "mlake", "AI") + card("Casey Adams", "cadams", "AI/ML systems") + card("Jordan Reed", "jreed", "Sustainable design"))
	}
	got := runFixture(t, context.Background(), q, store, rt, nil)
	if got.final.PageReads != 6 || len(got.rows) != 2 || got.final.APIRequests != 0 || got.final.Department != "Computer science" {
		t.Fatalf("missing interests on later pages %+v", got.final)
	}
	for _, row := range got.rows {
		if row.Name == "Jordan Reed" || !strings.Contains(row.Evidence.Excerpt, "AI") || strings.Contains(row.Evidence.Excerpt, "Artificial intelligence") {
			t.Fatal("lost verbatim evidence or matched another profile")
		}
	}
	q.All, q.Keywords = true, "AI, ML"
	both := runFixture(t, context.Background(), q, reopen(), rt, nil)
	if len(both.rows) != 1 || both.rows[0].Name != "Casey Adams" || both.final.PageReads != 0 {
		t.Fatalf("all-terms constraint or cached evidence lost %+v", both.final)
	}
}

func TestInitialsDoNotExpandOutsideComputingResearch(t *testing.T) {
	for _, l := range []lead{{Kind: "campus", Department: "Psychology"}, {Kind: "paper"}, {Kind: "lab"}} {
		if researchText(l, "ML") != "ml" {
			t.Fatal("used an ambiguous abbreviation outside computing")
		}
	}
	if got := researchText(lead{Kind: "campus", Department: "Computer science"}, "Mail and HTML, 5 ml"); got != "mail and html 5 ml" {
		t.Fatal("expanded a substring or lowercase unit")
	}
}

func TestIndexContinuationAfterEmptyPages(t *testing.T) {
	q := Query{Topics: "Water", Sources: faculty, Institution: "Example University", Roles: "Professor", Limit: 1}
	db, _ := localStore(t)
	log := &requestLog{}
	rt := func(r *http.Request) (*http.Response, error) {
		log.log(r)
		if r.URL.Host == orcid {
			return data(linksJSON("people/reed"))
		}
		if r.URL.Host == "faculty.example.edu" {
			return markup(profileHTML("Jordan Reed", "jreed", "water"))
		}
		if r.URL.Path == "/institutions" {
			return data(`{"results":[]}`)
		}
		if r.URL.Query().Get("page") == "5" {
			return data(researchLead("Example University", "Water"))
		}
		return data(fmt.Sprintf(`{"meta":{"count":400},"results":[%s{}]}`, strings.Repeat("{},", pageSize-1)))
	}
	got := runFixture(t, context.Background(), q, db, rt, nil)
	if !got.final.More || len(got.rows) != 0 {
		t.Fatal("first budget")
	}
	q.Deeper = true
	got = runFixture(t, context.Background(), q, db, rt, nil)
	if !log.contains("page=5") || len(got.rows) != 1 || got.final.APIRequests > 3 || !got.final.Exhausted || !got.final.Deeper {
		t.Fatalf("lost new page %+v", got.final)
	}
}

func TestBlockedProfileDoesNotHideLaterIndexPagesOrLoseRetry(t *testing.T) {
	db, reopen := localStore(t)
	q := Query{Topics: "Water", Sources: faculty, Institution: "Example University", Roles: "Professor", Limit: 2}
	first := researchLead("Example University", "Water")
	pageOne := strings.Replace(strings.Replace(first, `"count":1`, `"count":13`, 1), `"results":[`, `"results":[`+strings.Repeat("{},", pageSize-1), 1)
	pageTwo := strings.NewReplacer(sampleORCID, "0000-0000-0000-0002", "Jordan Reed", "Taylor Tree").Replace(first)
	blocked := true
	log := &requestLog{}
	rt := func(r *http.Request) (*http.Response, error) {
		log.log(r)
		switch r.URL.Host {
		case alex:
			if r.URL.Path == "/institutions" {
				return data(`{"results":[]}`)
			}
			switch r.URL.Query().Get("page") {
			case "1":
				return data(pageOne)
			case "2":
				return data(pageTwo)
			}
		case orcid:
			if strings.Contains(r.URL.Path, sampleORCID) {
				return data(linksJSON("people/reed"))
			}
			return data(linksJSON("people/tree"))
		case "faculty.example.edu":
			if r.URL.Path == "/people/reed" {
				if blocked {
					return response(404, "text/html", "")
				}
				return markup(profileHTML("Jordan Reed", "jreed", "water"))
			}
			return markup(profileHTML("Taylor Tree", "ttree", "water"))
		}
		t.Errorf("unexpected request %v", r.URL)
		return nil, errSource
	}
	got := runFixture(t, context.Background(), q, db, rt, nil)
	if got.final.Stage != "partial" || !log.contains("page=2") || len(got.rows) != 1 || got.rows[0].Name != "Taylor Tree" {
		t.Fatalf("isolated profile blocked later results %+v", got.final)
	}
	q.Seen = []string{digest(got.rows[0].Email)}
	blocked = false
	got = runFixture(t, context.Background(), q, reopen(), rt, nil)
	if got.final.Stage != "complete" || len(got.rows) != 1 || got.rows[0].Name != "Jordan Reed" || got.final.PageReads != 1 || got.final.APIRequests != 0 {
		t.Fatalf("retry skipped missed profile or reread successful pages %+v", got.final)
	}
}

func TestAlternateProfileResolvesOnePersonAndHonorsCooldown(t *testing.T) {
	q := Query{Topics: "Water", Sources: faculty, Institution: "Example University", Roles: "Professor", Limit: 2}
	for _, status := range []int{404, 429} {
		t.Run(strconv.Itoa(status), func(t *testing.T) {
			log := &requestLog{}
			got := runFixture(t, context.Background(), q, nil, func(r *http.Request) (*http.Response, error) {
				log.log(r)
				switch r.URL.Host {
				case alex:
					if r.URL.Path == "/institutions" {
						return data(`{"results":[]}`)
					}
					return data(researchLead("Example University", "Water"))
				case orcid:
					return data(`{"researcher-urls":{"researcher-url":[{"url":{"value":"https://faculty.example.edu/old"}},{"url":{"value":"https://faculty.example.edu/new"}}]}}`)
				case "faculty.example.edu":
					if r.URL.Path == "/old" {
						return response(status, "text/html", "")
					}
					return markup(profileHTML("Jordan Reed", "jreed", "water"))
				}
				t.Errorf("unexpected request %v", r.URL)
				return nil, errSource
			}, nil)
			if status == 404 && (got.final.Stage != "complete" || len(got.rows) != 1 || !log.contains("example.edu/new")) {
				t.Fatalf("alternate profile was not used %+v", got.final)
			}
			if status == 429 && (got.final.Stage != "partial" || len(got.rows) != 0 || log.contains("example.edu/new")) {
				t.Fatalf("cooldown ignored %+v", got.final)
			}
		})
	}
}
