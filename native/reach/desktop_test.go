package main

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Only 'go test -c' includes this entry point. The test runner installs that
// binary and the release Rust parser in a scratch directory. No production
// command line flag, environment variable or endpoint enables this transport.
func TestMain(m *testing.M) {
	if _, err := os.Stat(filepath.Join(filepath.Dir(os.Args[0]), ".synthetic-reach")); err == nil {
		c := publicClient()
		c.Transport = testTransport(desktopFixture)
		if runWithClient(os.Stdin, os.Stdout, c) != nil {
			os.Exit(1)
		}
		os.Exit(0)
	}
	os.Exit(m.Run())
}
func desktopFixture(r *http.Request) (*http.Response, error) {
	switch r.URL.Host {
	case ifas:
		if !strings.EqualFold(r.URL.Query().Get("SearchEmp"), "water") {
			return nil, errSource
		}
		html := syntheticUF(8)
		html += personCard("Alex Lakes", "program42@ufl.edu", "Professor", "Water management")
		html += personCard("Dana Kim", "dkim@ufl.edu", "Professor Emeritus", "Water quality")
		html += personCard("Sam Hill", "office@ufl.edu", "Professor", "Water quality")
		return markup(html)
	case "universityscholars.med.ufl.edu":
		select {
		case <-r.Context().Done():
			return nil, r.Context().Err()
		case <-time.After(1250 * time.Millisecond):
			return response(429, "text/html", "")
		}
	case "cas.uoregon.edu":
		return markup(`<div class="listing__row"><h2 class="views-field-lname">Alex Lakes</h2><div class="views-field-job-title">Professor</div><a href="mailto:dept123@uoregon.edu">Email</a><div class="views-field-keywords"><span class="field-content">Sleep and memory consolidation</span></div></div>`)
	case "psychology.northwestern.edu":
		return markup(`<article class="people"><div class="people-content"><h3>Sam Greene</h3><p class="title">Professor of Cognitive Psychology</p><p>sgreene@northwestern.edu<br>Sleep and memory retrieval</p></div></article>`)
	case "psychology.uchicago.edu":
		i := 0
		if r.URL.Query().Get("page") == "1" {
			i = 1
		}
		return markup(chicagoPage(i))
	case alex:
		if r.URL.Path == "/institutions" {
			return data(`{"results":[]}`)
		}
		return data(researchLead("Example University", "Water management"))
	case orcid:
		return data(linksJSON("people/reed"))
	case "faculty.example.edu":
		return markup(profileHTML("Jordan Reed", "jreed", "water"))
	case cross:
		return data(`{"message":{"items":[]}}`)
	}
	return nil, fmt.Errorf("unexpected fixture destination %s", r.URL.Host)
}
