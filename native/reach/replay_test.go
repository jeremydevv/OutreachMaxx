package main

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// This transport exists in the test binary only. It measures the two dispatch
// policies with identical payloads and the real Rust subprocess. We remove rate
// delays only on these synthetic domains to isolate scheduling from public quotas.
type timing struct{ first, total time.Duration }
type summary struct {
	FirstP50 float64 `json:"firstP50Ms"`
	FirstP95 float64 `json:"firstP95Ms"`
	TotalP50 float64 `json:"totalP50Ms"`
	TotalP95 float64 `json:"totalP95Ms"`
}

func summarize(samples []timing) summary {
	first, total := []float64{}, []float64{}
	for _, s := range samples {
		first = append(first, float64(s.first)/1e6)
		total = append(total, float64(s.total)/1e6)
	}
	sort.Float64s(first)
	sort.Float64s(total)
	p := func(a []float64, v float64) float64 {
		return math.Round(a[int(math.Ceil(float64(len(a))*v))-1]*100) / 100
	}
	return summary{p(first, .50), p(first, .95), p(total, .50), p(total, .95)}
}
func schedule(t *testing.T, batch bool, delays []int, seed int) timing {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	var active, peak atomic.Int32
	rt := func(r *http.Request) (*http.Response, error) {
		p := active.Add(1)
		for old := peak.Load(); old < p; old = peak.Load() {
			if peak.CompareAndSwap(old, p) {
				break
			}
		}
		defer active.Add(-1)
		if r.URL.Host == orcid {
			i, err := strconv.Atoi(strings.Split(r.URL.Path, "/")[2][15:])
			if err != nil || i < 0 || i >= len(delays) {
				return nil, errSource
			}
			select {
			case <-time.After(time.Duration(delays[i]+(seed+3*i)%4) * time.Millisecond):
			case <-r.Context().Done():
				return nil, r.Context().Err()
			}
			return data(linksJSON(fmt.Sprintf("people/%d", i)))
		}
		id, _ := strconv.Atoi(strings.TrimPrefix(r.URL.Path, "/people/"))
		time.Sleep(time.Millisecond)
		return markup(profileHTML("Jordan "+lastName(id), "j"+strings.ToLower(lastName(id)), "water quality"))
	}
	var people []lead
	for i := range delays {
		people = append(people, lead{Name: "Jordan " + lastName(i), Org: "Example University", ORCID: fmt.Sprintf("0000-0000-0000-%04d", i), Region: "US"})
	}
	q, err := validate(Query{Roles: "Professors", Topics: "water", Institution: "Example University", Sources: faculty, Limit: len(people)})
	if err != nil {
		t.Fatal(err)
	}
	parser := &rustExtractor{ctx: ctx, binary: parserPath(t)}
	defer parser.close()
	n := newNetwork(&http.Client{Transport: testTransport(rt)}, 96)
	fastGate(n, orcid, "faculty.example.edu")
	var start time.Time
	var sample timing
	keys := map[string]bool{}
	e := &engine{q: q, parser: parser, net: n, now: time.Now, counts: map[string]int{}, unavailable: map[string]bool{}, emitted: map[string]bool{},
		emit: func(ev Event) {
			for _, r := range ev.Rows {
				if sample.first == 0 {
					sample.first = time.Since(start)
				}
				if keys[r.Email] || !r.Evidence.RoleConfirmed || !r.Evidence.EmailConfirmed {
					t.Fatal("wrong or duplicate synthetic identity")
				}
				keys[r.Email] = true
			}
		}}
	start = time.Now()
	if batch {
		for i := 0; i < len(people); i += 3 {
			e.pool(ctx, people[i:min(i+3, len(people))])
		}
	} else {
		e.pool(ctx, people)
	}
	sample.total = time.Since(start)
	if active.Load() != 0 || peak.Load() != 3 || len(keys) != len(people) || int(n.pages.Load()+n.api.Load()) != 2*len(people) {
		t.Fatalf("scheduler quality failure: peak %d, found %d", peak.Load(), len(keys))
	}
	for i := range people {
		if !keys["j"+strings.ToLower(lastName(i))+"@example.edu"] {
			t.Fatal("incorrect identity")
		}
	}
	return sample
}
func TestBoundedRollingPool(t *testing.T) {
	schedule(t, false, []int{5, 4, 3, 2, 3, 5, 1}, 0)
}
func TestReplayBenchmark(t *testing.T) {
	if os.Getenv("REACH_BENCHMARK") != "1" {
		t.Skip("run npm run bench:reach for repeated timing trials")
	}
	const count = 21
	report := map[string]any{"trials": count, "unit": "ms"}
	for name, delays := range map[string][]int{
		"uniform":  {12, 12, 12, 12, 12, 12, 12, 12, 12, 12, 12, 12},
		"mixed":    {65, 6, 8, 48, 11, 4, 53, 8, 9, 49, 5, 7},
		"slowTail": {125, 4, 5, 12, 10, 6, 10, 6, 2, 6, 3, 7},
	} {
		var fixed, continuous []timing
		for i := 0; i < count; i++ {
			if i%2 == 0 {
				fixed = append(fixed, schedule(t, true, delays, i))
			}
			continuous = append(continuous, schedule(t, false, delays, i))
			if i%2 == 1 {
				fixed = append(fixed, schedule(t, true, delays, i))
			}
		}
		report[name] = map[string]summary{"fixed3": summarize(fixed), "rolling3": summarize(continuous)}
	}
	var cold, warm, next []timing
	body := syntheticUF(90)
	for range count {
		store, reopen := localStore(t)
		q := ufQuery(10)
		rt := func(*http.Request) (*http.Response, error) { return markup(body) }
		for run := range 3 {
			if run > 0 {
				store = reopen()
			}
			got := runFixture(t, context.Background(), q, store, rt, nil)
			if got.final.APIRequests != 0 || (run == 0 && got.final.PageReads != 1) || (run != 0 && got.final.PageReads != 0) || len(got.rows) != q.Limit {
				t.Fatalf("unexpected replay %+v", got.final)
			}
			sample := timing{got.first, got.elapsed}
			switch run {
			case 0:
				cold = append(cold, sample)
			case 1:
				warm = append(warm, sample)
				for _, r := range got.rows {
					q.Seen = append(q.Seen, digest(r.Email))
				}
				q.Limit = 50
			case 2:
				if got.final.Skipped != 10 || got.rows[0].Name != "Jordan "+lastName(11) {
					t.Fatal("next batch overlapped")
				}
				next = append(next, sample)
			}
		}
	}
	report["page"] = map[string]summary{"cold10": summarize(cold), "reopen10": summarize(warm), "next50": summarize(next)}
	out, err := json.Marshal(report)
	if err != nil {
		t.Fatal(err)
	}
	fmt.Println("REACH_TIMINGS " + string(out))
}
