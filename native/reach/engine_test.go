package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestDirectoryReopenNextRefreshAndFiltering(t *testing.T) {
	store, reopen := localStore(t)
	ctx := context.Background()
	q := ufQuery(3)
	body := syntheticUF(9) + personCard("Jordan Reedab", "jreedab@ufl.edu", "Professor", "Water quality") +
		personCard("A Former", "aformer@ufl.edu", "Professor Emeritus", "Water quality") +
		personCard("Wrong Topic", "wtopic@ufl.edu", "Professor", "Data mining") +
		personCard("Staff Member", "smember@ufl.edu", "Software Engineer", "Water quality")
	var requests atomic.Int32
	fixture := func(r *http.Request) (*http.Response, error) {
		requests.Add(1)
		if r.URL.Host != ifas || !strings.EqualFold(r.URL.Query().Get("SearchEmp"), "water") {
			t.Errorf("unexpected URL %s", r.URL)
		}
		return markup(body)
	}
	first := runFixture(t, ctx, q, store, fixture, nil)
	if first.final.PageReads != 1 || first.final.APIRequests != 0 || first.final.Stage != "target" || !first.final.Persistent || len(first.rows) != 3 {
		t.Fatalf("cold %+v", first.final)
	}
	store = reopen()
	for _, r := range first.rows {
		if !r.Evidence.EmailConfirmed || !r.Evidence.RoleConfirmed || r.Evidence.Eligibility != "Not confirmed" {
			t.Fatal("unsupported evidence")
		}
		q.Seen = append(q.Seen, digest(r.Email))
	}
	q.Limit = 5
	q.Exclude = lastName(5)
	next := runFixture(t, ctx, q, store, fixture, nil)
	if requests.Load() != 1 || next.final.CacheHits != 1 || next.final.Skipped != 3 || len(next.rows) != 5 || next.rows[1].Name != "Jordan "+lastName(6) {
		t.Fatalf("next %+v", next.final)
	}
	q.Refresh = true
	runFixture(t, ctx, q, store, fixture, nil)
	if requests.Load() != 2 {
		t.Fatalf("refresh made %d requests", requests.Load()-1)
	}
}
func TestDirectoryOnlyStopsAtPerOrgCap(t *testing.T) {
	q := ufQuery(6)
	q.PerOrg = 2
	got := runFixture(t, context.Background(), q, nil, func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != ifas {
			t.Error("should stop when organization full")
		}
		return markup(syntheticUF(6))
	}, nil)
	if len(got.rows) != 2 || got.final.Persistent {
		t.Errorf("per org cap %+v", got.final)
	}
}
func TestPartialOnFailureCancellationOrTimeout(t *testing.T) {
	for _, stop := range []string{"rate", "timeout", "cancel"} {
		t.Run(stop, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			if stop == "timeout" {
				cancel()
				ctx, cancel = context.WithTimeout(context.Background(), 250*time.Millisecond)
			}
			defer cancel()
			q := ufQuery(5)
			first := make(chan struct{})
			got := runFixture(t, ctx, q, nil, func(r *http.Request) (*http.Response, error) {
				if r.URL.Host == ifas {
					return markup(syntheticUF(1))
				}
				select {
				case <-first:
				default:
					t.Error("second request started before first result delivered")
				}
				if stop == "rate" {
					return response(429, "text/html", "")
				}
				<-r.Context().Done()
				return nil, r.Context().Err()
			}, func(e *engine) {
				orig := e.emit
				e.emit = func(ev Event) {
					orig(ev)
					if ev.Type == "contacts" {
						close(first)
						if stop == "cancel" {
							cancel()
						}
					}
				}
			})
			expected := "partial"
			if stop == "cancel" {
				expected = "stopped"
			}
			if len(got.rows) != 1 || got.final.Stage != expected || got.first == 0 {
				t.Fatalf("results lost %+v", got.final)
			}
			if stop == "rate" && !strings.Contains(strings.Join(got.final.Unavailable, ","), "rate limited") {
				t.Error("missing rate limit notice")
			}
			if stop == "cancel" && got.final.PageReads != 1 {
				t.Fatal("additional lookup after stop")
			}
		})
	}
}
func TestExactKeywordRoleLocationFilters(t *testing.T) {
	for _, tc := range []struct {
		keyword, location string
		all, remote       bool
		want              int
	}{
		{"water, quality", "Florida", true, false, 1}, {"water, quality", "United States (US)", true, false, 1},
		{"water, rocks", "United States", true, false, 0}, {"water, rocks", "Florida", false, false, 1},
		{"water", "California", false, false, 0}, {"ate", "Florida", false, false, 0},
		{"water", "Florida", false, true, 1},
	} {
		q := ufQuery(1)
		q.Keywords = tc.keyword
		q.Locations = tc.location
		q.All = tc.all
		q.Remote = tc.remote
		got := runFixture(t, context.Background(), q, nil, func(r *http.Request) (*http.Response, error) {
			if r.URL.Host == ifas {
				return markup(syntheticUF(2))
			}
			return markup("<html></html>")
		}, nil)
		if len(got.rows) != tc.want {
			t.Errorf("filter %+v returned %d", tc, len(got.rows))
		}
	}
}
func TestSourcesControlActualCallsAndPublicationOnlyTopics(t *testing.T) {
	for _, tc := range []struct {
		sources, path, topic string
		page, paper, found   bool
	}{
		{faculty, "people/reed", "water", true, false, true},
		{labs, "people/reed", "water", false, false, false},
		{labs, "lab/reed", "water", true, false, true},
		{faculty, "lab/reed", "water", false, false, false},
		{publications, "people/reed", "soil", true, true, true},
		{faculty, "people/reed", "soil", true, false, false},
		{faculty + ", " + publications, "people/reed", "soil", true, true, true},
	} {
		q := Query{Sources: tc.sources, Roles: "Professors", Topics: "water", Locations: "United States", Limit: 3}
		log := &requestLog{}
		got := runFixture(t, context.Background(), q, nil, func(r *http.Request) (*http.Response, error) {
			log.log(r)
			switch r.URL.Host {
			case alex:
				return data(researchLead("Example University", "Water management techniques"))
			case cross:
				return data(`{"message":{"items":[]}}`)
			case orcid:
				return data(linksJSON(tc.path))
			case "faculty.example.edu":
				return markup(profileHTML("Jordan Reed", "jreed", tc.topic))
			case ifas, "universityscholars.med.ufl.edu":
				return markup("<html></html>")
			}
			t.Error("unrequested source")
			return nil, errSource
		}, nil)
		if log.contains("faculty.example.edu") != tc.page || log.contains(cross) != tc.paper || log.contains(ifas) != strings.Contains(tc.sources, faculty) || (len(got.rows) > 0) != tc.found {
			t.Errorf("%+v results=%d calls=%v", tc, len(got.rows), log.urls)
		}
		if tc.topic == "soil" && len(got.rows) > 0 && strings.Contains(strings.ToLower(got.rows[0].Evidence.Excerpt), "water") {
			t.Error("attributed a paper title to the university page")
		}
	}
}
func TestNamedLookupSeparatesInstitutionCaches(t *testing.T) {
	s, _ := localStore(t)
	q := Query{Targets: "Jordan Reed", Sources: faculty, Roles: "Professor", Limit: 2, Institution: "Other University"}
	rt := func(r *http.Request) (*http.Response, error) {
		switch r.URL.Host {
		case alex:
			return data(`{"results":[{"display_name":"Jordan Reed","orcid":"0000-0000-0000-0001","last_known_institutions":[{"display_name":"Example University","country_code":"US"}]}]}`)
		case orcid:
			return data(linksJSON("people/reed"))
		default:
			return markup(profileHTML("Jordan Reed", "jreed", "water"))
		}
	}
	if got := runFixture(t, context.Background(), q, s, rt, nil); len(got.rows) != 0 {
		t.Fatal("wrong institution")
	}
	q.Institution = "Example University"
	if got := runFixture(t, context.Background(), q, s, rt, nil); len(got.rows) != 1 {
		t.Fatal("cached other institution prevented named lookup")
	}
}
func TestBudgetAndPaging(t *testing.T) {
	q := Query{Sources: faculty, Roles: "Professors", Topics: "water", Limit: 2, Institution: "Example University"}
	got := runFixture(t, context.Background(), q, nil, func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != alex {
			t.Error("unexpected source")
			return nil, errSource
		}
		if r.URL.Path == "/institutions" {
			return data(`{"results":[]}`)
		}
		page, _ := strconv.Atoi(r.URL.Query().Get("page"))
		if page < 1 || page > 4 {
			t.Errorf("unexpected page %d", page)
		}
		return data(fmt.Sprintf(`{"meta":{"count":400},"results":[%s{}]}`, strings.Repeat("{},", pageSize-1)))
	}, func(e *engine) { e.net.remaining.Store(2) })
	if got.final.Stage != "budget" || !got.final.More || got.final.APIRequests != 2 {
		t.Errorf("budget not enforced %+v", got.final)
	}
}
func TestContractRejectsPrivateAndOversizeData(t *testing.T) {
	for _, body := range []string{
		`{"version":1,"query":{"topics":"water","roles":"Professor","sources":"Faculty directories","limit":2,"profile":"private"}}`,
		`{"version":2,"query":{}}`,
		`{"version":1,"query":{"topics":"user@example.org","roles":"Professor","sources":"Faculty directories","limit":2}}`,
	} {
		var out bytes.Buffer
		err := run(strings.NewReader(body+"\n"), &out)
		if !errors.Is(err, badQuery) || out.Len() != 0 {
			t.Error("accepted unexpected data")
		}
	}
	for _, field := range []func(*Query){
		func(q *Query) { q.Seen = []string{"a@example.edu"} },
		func(q *Query) { q.Sources = "Personal mail" },
		func(q *Query) { q.Targets = "https://localhost/private" },
		func(q *Query) { q.Limit = 101 },
		func(q *Query) { q.Institution = "A,B,C,D" },
		func(q *Query) { q.Keywords = strings.Repeat("q", 2401) },
	} {
		q := ufQuery(1)
		field(&q)
		if _, err := validate(q); err == nil {
			t.Fatal("invalid input accepted")
		}
	}
}

func TestEvidenceTiebreakDoesNotChangeTopicScores(t *testing.T) {
	got := runFixture(t, context.Background(), ufQuery(2), nil, func(*http.Request) (*http.Response, error) {
		return markup(personCard("Reese West", "unlisted42@ufl.edu", "Professor", "Water quality") + personCard("Taylor West", "twest@ufl.edu", "Professor", "Water quality"))
	}, nil)
	if len(got.rows) != 2 || got.rows[0].Score != got.rows[1].Score || !got.rows[0].Evidence.EmailConfirmed || got.rows[1].Evidence.EmailConfirmed {
		t.Fatal("prefer the stronger attribution when topic scores tie")
	}
}
