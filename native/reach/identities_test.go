package main

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

func TestBatchIdentityJoinIsExact(t *testing.T) {
	s, _ := localStore(t)
	people := make([]lead, 96)
	for i := range people {
		people[i] = lead{ID: fmt.Sprintf("https://openalex.org/A%d", i+1)}
	}
	people[3].ORCID = "0000-0000-0000-0003"
	people[5].ID = people[1].ID
	var calls int
	c := publicClient()
	c.Transport = testTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		filter := r.URL.Query().Get("filter")
		if !strings.HasPrefix(filter, "id:") || len(strings.Split(filter, "|")) != 94 || r.URL.Path != "/authors" || strings.Contains(filter, "|A4|") {
			t.Errorf("unexpected batch %s", filter)
		}
		return data(`{"results":[{"id":"https://openalex.org/A2","orcid":"https://orcid.org/0000-0000-0000-0002"},{"id":"https://openalex.org/A999","orcid":"https://orcid.org/0000-0000-0000-0999"},{"id":"https://openalex.org/A1","orcid":"0000-0000-0000-0001"}]}`)
	})
	e := engine{memo: memo{store: s}, net: newNetwork(c, 2)}
	for range 2 {
		list := append([]lead(nil), people...)
		if err := e.completeIDs(context.Background(), list); err != nil {
			t.Fatal(err)
		}
		for i, l := range list {
			want := map[int]string{0: sampleORCID, 1: "0000-0000-0000-0002", 3: "0000-0000-0000-0003", 5: "0000-0000-0000-0002"}[i]
			if want != l.ORCID {
				t.Errorf("wrong ID for row %d", i)
			}
		}
	}
	if calls != 1 {
		t.Errorf("expected one API request, got %d", calls)
	}
}

func TestExactInstitutionIDConstrainedToEachAuthor(t *testing.T) {
	s, _ := localStore(t)
	q := Query{Topics: "Water", Roles: "Professor", Sources: faculty, Institution: "Example University", Limit: 1}
	log := &requestLog{}
	call := func(r *http.Request) (*http.Response, error) {
		log.log(r)
		switch r.URL.Path {
		case "/institutions":
			return data(`{"results":[{"id":"https://openalex.org/I7","display_name":"Example University"}]}`)
		case "/works":
			if r.URL.Query().Get("filter") != "institutions.id:I7" || strings.Contains(r.URL.Query().Get("search"), "University") {
				t.Error("organization not filtered by ID")
			}
			return data(`{"results":[{"title":"Water research","authorships":[{"author":{"display_name":"Wrong Person","orcid":"0000-0000-0000-0002"},"institutions":[{"display_name":"Different Example University","id":"https://openalex.org/I72"}]},{"author":{"display_name":"Jordan Reed","orcid":"0000-0000-0000-0001"},"institutions":[{"display_name":"Example University","id":"https://openalex.org/I7"}]}]}]}`)
		case "/v3.0/" + sampleORCID + "/person":
			return data(linksJSON("people/reed"))
		case "/people/reed":
			return markup(profileHTML("Jordan Reed", "jreed", "water"))
		default:
			t.Error("looked up wrong coauthor")
			return nil, errSource
		}
	}
	got := runFixture(t, context.Background(), q, s, call, nil)
	if len(got.rows) != 1 || got.final.APIRequests != 3 || got.final.PageReads != 1 {
		t.Fatal("wrong school")
	}
	q.Limit = 2
	got = runFixture(t, context.Background(), q, s, call, nil)
	if got.final.APIRequests != 0 || got.final.PageReads != 0 {
		t.Fatal("repeated work after batch change")
	}
}

func TestPublicationDoesNotCreateAnUnverifiedContact(t *testing.T) {
	q := Query{Topics: "wearable sensors", Sources: publications, Roles: "Professor", Limit: 4}
	rt := func(r *http.Request) (*http.Response, error) {
		if r.URL.Host == alex {
			return data(`{"results":[]}`)
		}
		if r.URL.Host != cross {
			t.Error("looked up a person without an identifier")
			return nil, errSource
		}
		return data(`{"message":{"items":[{"title":["Wearable sensors for athletics"],"DOI":"10.1234/test.17","author":[{"given":"Jordan","family":"Reed","affiliation":[{"name":"Example University"}]}]},{"title":["Wearable sensors for data collection"],"DOI":"https://invalid.example.org","author":[{"given":"Alex","family":"Lakes","affiliation":[{"name":"Example University"}]}]}]}}`)
	}
	got := runFixture(t, context.Background(), q, nil, rt, nil)
	if len(got.final.Papers) != 1 || got.final.Papers[0].URL != "https://doi.org/10.1234/test.17" || len(got.rows) != 0 || got.final.Found != 0 {
		t.Fatal("unverified author was promoted or paper lost")
	}
	q.Sources = faculty
	q.Institution = "Example University"
	got = runFixture(t, context.Background(), q, nil, rt, nil)
	if len(got.final.Papers) > 0 {
		t.Error("publication results without opt-in")
	}
}
