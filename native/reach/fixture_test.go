package main

import (
	"context"
	"crypto/rand"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/time/rate"
)

type testTransport func(*http.Request) (*http.Response, error)

func (f testTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func response(status int, kind, body string) (*http.Response, error) {
	return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body)), Header: http.Header{"Content-Type": {kind}}}, nil
}
func markup(s string) (*http.Response, error) { return response(200, "text/html", s) }
func data(s string) (*http.Response, error)   { return response(200, "application/json", s) }
func parserPath(t testing.TB) string {
	t.Helper()
	platform := map[string]string{"darwin": "mac", "windows": "win", "linux": "linux"}[runtime.GOOS]
	arch := map[string]string{"amd64": "x64", "arm64": "arm64"}[runtime.GOARCH]
	binary := "reach-evidence"
	if runtime.GOOS == "windows" {
		binary += ".exe"
	}
	path := filepath.Join("..", "..", ".runtime", "reach", platform+"-"+arch, binary)
	if _, err := os.Stat(path); err != nil {
		t.Fatal("build the local parser first with npm run build:reach")
	}
	return path
}
func localStore(t testing.TB) (*storage, func() *storage) {
	t.Helper()
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "synthetic.db")
	var store *storage
	reopen := func() *storage {
		if store != nil {
			if err := store.db.Close(); err != nil {
				t.Fatal(err)
			}
		}
		var err error
		store, err = openStorage(path, key, time.Now)
		if err != nil {
			t.Fatal(err)
		}
		return store
	}
	t.Cleanup(func() {
		if store != nil {
			store.db.Close()
		}
	})
	return reopen(), reopen
}
func fastGate(n *network, hosts ...string) {
	for _, h := range hosts {
		g, _ := n.gate(h)
		g.limiter = rate.NewLimiter(rate.Inf, 1)
	}
}

type trace struct {
	rows           []Contact
	events         []Event
	final          Progress
	first, elapsed time.Duration
}

func runFixture(t testing.TB, ctx context.Context, raw Query, db *storage, rt testTransport, setup func(*engine)) trace {
	t.Helper()
	started := time.Now()
	q, err := validate(raw)
	if err != nil {
		t.Fatal(err)
	}
	parser := &rustExtractor{ctx: ctx, binary: parserPath(t)}
	defer parser.close()
	net := newNetwork(&http.Client{Transport: rt, CheckRedirect: publicClient().CheckRedirect}, 96)
	fastGate(net, ifas, alex, orcid, cross, "universityscholars.med.ufl.edu", "faculty.example.edu")
	out := trace{}
	e := &engine{q: q, net: net, memo: memo{store: db, refresh: q.Refresh}, parser: parser, now: time.Now, emit: func(ev Event) {
		if len(ev.Rows) > 0 && out.first == 0 {
			out.first = time.Since(started)
		}
		out.events = append(out.events, ev)
		out.rows = append(out.rows, ev.Rows...)
		out.final = ev.Progress
		if ev.Progress.Found != len(out.rows) {
			t.Errorf("wrong progress count, got %d want %d", ev.Progress.Found, len(out.rows))
		}
	}}
	if setup != nil {
		setup(e)
	}
	e.run(ctx)
	out.elapsed = time.Since(started)
	if len(out.events) < 2 || out.events[0].Type != "progress" || out.events[len(out.events)-1].Type != "done" {
		t.Fatal("missing start or finish")
	}
	return out
}

type requestLog struct {
	mu   sync.Mutex
	urls []string
}

func (l *requestLog) log(r *http.Request) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.urls = append(l.urls, r.URL.String())
}
func (l *requestLog) contains(term string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return strings.Contains(strings.Join(l.urls, " "), term)
}
func ufQuery(n int) Query {
	return Query{Topics: "water", Roles: "Professors", Institution: "UF", Locations: "Florida", Sources: faculty, Limit: n}
}
func personCard(name, email, title, topic string) string {
	return fmt.Sprintf("<div class='col'><div class='card'><p class='emp-name'>%s</p><p class='emp-title'>%s</p><p>Specialty: %s</p><a href='mailto:%s'>Email</a></div></div>", name, title, topic, email)
}
func lastName(i int) string { return "Reed" + string(rune('a'+i/26)) + string(rune('a'+i%26)) }
func syntheticUF(n int) string {
	var body strings.Builder
	for i := 1; i <= n; i++ {
		body.WriteString(personCard("Jordan "+lastName(i), "j"+strings.ToLower(lastName(i))+"@ufl.edu", "Professor", "Water quality"))
	}
	return body.String()
}

const sampleORCID = "0000-0000-0000-0001"

func researchLead(org, title string) string {
	return fmt.Sprintf("{\"meta\":{\"count\":1},\"results\":[{\"title\":%q,\"authorships\":[{\"author\":{\"display_name\":\"Jordan Reed\",\"orcid\":%q},\"institutions\":[{\"display_name\":%q,\"country_code\":\"US\"}]}]}]}", title, sampleORCID, org)
}
func linksJSON(path string) string {
	return fmt.Sprintf("{\"researcher-urls\":{\"researcher-url\":[{\"url\":{\"value\":\"https://faculty.example.edu/%s\"}}]}}", path)
}
func profileHTML(name, local, topic string) string {
	return fmt.Sprintf("<article><h1>%s, Professor</h1><p>Example University</p><p>Research area in %s.</p><a href='mailto:%s@example.edu'>Email</a></article>", name, topic, local)
}
