package main

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestSTEMDirectoriesKeepTopicEvidenceInsideEachCard(t *testing.T) {
	const berkeley = `<div class="cc-image-list__item__content">
     <h3>Pat Reader</h3><p><strong>Assistant Professor</strong><br>preader@berkeley.edu<br>
     <strong>Research Interests:</strong> <a>Control, Intelligent Systems, and Robotics (CIR)</a><br>
     <strong>Teaching Schedule:</strong><br><a>Machine learning</a></p></div>
     <div class="cc-image-list__item__content"><h3>Leslie Parks</h3>
     <p><strong>Professor</strong><br>lparks@cs.berkeley.edu<br><strong>Research Interests:</strong>
     <a>Operating systems</a><br><strong>Teaching Schedule:</strong><br><a>Robotics</a></p></div>
     <div class="cc-image-list__item__content"><h3>Rowan Stone</h3><p><strong>Professor</strong>
     <br>rstone@example.edu<br><strong>Research Interests:</strong><a>Robotics</a></p></div>`
	const northwestern = `<div class="person"><div class="details"><h4>Jay Sample</h4><p class="title">Professor of Electrical Engineering<br></p><a class="email" href="mailto:jsample@northwestern.edu">Email</a>
    </div><div class="description"><p><strong>AI-related Research Areas:</strong> Machine learning, computer vision</p><p><a>Other profile</a></p></div></div>
    <div class="person"><div class="details"><h4>Casey Former</h4><p class="title">Professor Emeritus</p>
    <a href="mailto:cformer@northwestern.edu">Email</a></div><div class="description"><p>Robotics</p></div></div>`
	rt := func(r *http.Request) (*http.Response, error) {
		switch r.URL.Host {
		case "www2.eecs.berkeley.edu":
			return markup(berkeley)
		case "www.ai.northwestern.edu":
			return markup(northwestern)
		case "psychology.northwestern.edu":
			return markup(`<article class="people"><div class="people-content"><h3>Another Researcher</h3><p class="title">Professor</p></div></article>`)
		}
		return nil, errSource
	}
	q := Query{Topics: "robotics, machine learning", Institution: "University of California · Berkeley, Northwestern University", Locations: "United States", Roles: "Professors", Sources: faculty, Limit: 20}
	s, reopen := localStore(t)
	got := runFixture(t, context.Background(), q, s, rt, nil)
	if len(got.rows) != 2 || got.final.APIRequests != 0 || got.final.Stage != "complete" {
		t.Fatalf("wrong campus evidence %+v", got.final)
	}
	for _, r := range got.rows {
		if !r.Evidence.EmailConfirmed || !r.Evidence.RoleConfirmed || r.Evidence.Excerpt == "" {
			t.Error("evidence missing")
		}
		if r.Name == "Pat Reader" && (strings.Contains(strings.ToLower(r.Evidence.Excerpt), "machine learning") || r.Area != "robotics") {
			t.Error("course attributed as research")
		}
	}
	q.Institution = "UC Berkeley"
	q.Topics = "machine learning"
	none := runFixture(t, context.Background(), q, reopen(), rt, nil)
	if none.final.Found != 0 || none.final.CacheHits != 1 || none.final.APIRequests+none.final.PageReads != 0 {
		t.Fatal("did not reuse scoped directory for alternate terms")
	}
}

// A fast university with an ambiguous alias should not fill the entire result
// limit before a slower university can return a corroborated contact.
func TestInFlightEvidenceWinsOverFastAmbiguousAddresses(t *testing.T) {
	s, reopen := localStore(t)
	q := Query{Topics: "Robotics", Roles: "Professor", Locations: "United States", Sources: faculty, Limit: 1}
	rt := func(r *http.Request) (*http.Response, error) {
		switch r.URL.Host {
		case "www.cs.cornell.edu":
			return markup(`<div class="directory-card"><div class="name">Terry Winter</div><div class="position-titles">Professor</div>dept123@cornell.edu<div class="item--detail"><div class="item-content">Robotics</div></div></div>`)
		case "www2.eecs.berkeley.edu":
			return markup(`<div class="cc-image-list__item__content"><h3>Lee Green</h3><p><strong>Professor</strong>lgreen@berkeley.edu<br><strong>Research Interests:</strong><a>Graphics</a></p></div>`)
		case "www.ai.northwestern.edu":
			time.Sleep(85 * time.Millisecond)
			return markup(`<div class="person"><div class="details"><h4>Jay Sample</h4><p class="title">Professor</p><a href="mailto:jsample@northwestern.edu">Email</a></div><div class="description"><p>Robotics</p></div></div>`)
		}
		return nil, errSource
	}
	got := runFixture(t, context.Background(), q, s, rt, nil)
	if len(got.rows) != 1 || got.rows[0].Name != "Jay Sample" || !got.rows[0].Evidence.EmailConfirmed || !got.final.More {
		t.Fatalf("timing chose weak address: %+v", got.final)
	}
	q.Seen = []string{digest(got.rows[0].Email)}
	next := runFixture(t, context.Background(), q, reopen(), rt, nil)
	if len(next.rows) != 1 || next.rows[0].Name != "Terry Winter" || next.rows[0].Evidence.EmailConfirmed || next.final.PageReads != 0 {
		t.Fatal("lost deferred row on continuation")
	}
}
