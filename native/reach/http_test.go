package main

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/netip"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestPublicDestinationsAndRedirects(t *testing.T) {
	for _, ip := range []string{"127.0.0.1", "::1", "::ffff:127.0.0.1", "0.0.0.0", "169.254.3.4", "10.3.4.5", "192.168.1.2", "100.88.0.2", "172.20.0.2", "198.51.100.4", "fe80::1", "fc00::1", "2001:db8::1"} {
		if publicAddress(netip.MustParseAddr(ip)) {
			t.Errorf("invalid address %s", ip)
		}
	}
	for _, ip := range []string{"8.8.8.8", "2606:4700:4700::1111"} {
		if !publicAddress(netip.MustParseAddr(ip)) {
			t.Error("public IP denied")
		}
	}
	for _, s := range []string{"http://example.edu/", "https://user@example.edu/", "https://example.edu:443/", "https://evil.test/?example.edu", "file:///tmp/example.edu", "https://example.edu.fake.com/", "https://127.0.0.1/"} {
		if _, err := universityURL(s); err == nil {
			t.Errorf("accepted %s", s)
		}
	}
	n := newNetwork(publicClient(), 5)
	var count atomic.Int32
	n.client.Transport = testTransport(func(r *http.Request) (*http.Response, error) {
		count.Add(1)
		if r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" || r.Header.Get("Referer") != "" {
			t.Error("unexpected credentials")
		}
		res, _ := response(301, "text/html", "")
		res.Header.Set("Location", "https://localhost/")
		return res, nil
	})
	if _, _, err := n.get(context.Background(), "https://faculty.example.edu/profile", true); !errors.Is(err, errURL) || count.Load() != 1 {
		t.Error("untrusted redirect followed")
	}
	if _, _, err := n.get(context.Background(), "https://example.org/", false); !errors.Is(err, errURL) || count.Load() != 1 {
		t.Error("untrusted API")
	}
}
func TestRateLimitRetryAndHeaders(t *testing.T) {
	for _, c := range []struct {
		first int
		delay string
		want  int
		err   error
	}{
		{429, "30", 1, errLimit}, {502, "0", 2, nil}, {503, "300", 1, errSource}, {504, "0", 2, nil}, {404, "", 1, errSource},
	} {
		var calls atomic.Int32
		n := newNetwork(publicClient(), 3)
		fastGate(n, orcid)
		n.client.Transport = testTransport(func(r *http.Request) (*http.Response, error) {
			if calls.Add(1) == 1 {
				res, _ := response(c.first, "application/json", "")
				if c.delay != "" {
					res.Header.Set("Retry-After", c.delay)
				}
				return res, nil
			}
			return data("{}")
		})
		addr := "https://" + orcid + "/v3.0/" + sampleORCID + "/person"
		_, _, err := n.get(context.Background(), addr, false)
		if !errors.Is(err, c.err) || int(calls.Load()) != c.want {
			t.Errorf("retry %d: calls %d err %v", c.first, calls.Load(), err)
		}
		if c.first == 429 {
			if _, _, err = n.get(context.Background(), addr, false); !errors.Is(err, errLimit) || calls.Load() != 1 {
				t.Error("provider cooldown ignored")
			}
		}
	}
	if retryDelay("not-a-duration") != 2*time.Second {
		t.Error("invalid retry header")
	}
}
func TestBoundedContentAndLatin1(t *testing.T) {
	for _, tc := range []struct {
		kind, body string
		ok         bool
	}{
		{"image/jpeg", "image", false}, {"text/html", strings.Repeat("a", 2000001), false}, {"text/html; charset=iso-8859-1", "Zo\xeb", true},
	} {
		n := newNetwork(publicClient(), 1)
		n.client.Transport = testTransport(func(r *http.Request) (*http.Response, error) {
			return response(200, tc.kind, tc.body)
		})
		b, _, err := n.get(context.Background(), "https://faculty.example.edu/", true)
		if tc.ok && (err != nil || string(b) != "Zoë") || !tc.ok && err == nil {
			t.Error("unexpected HTML content handling")
		}
	}
}
func TestConcurrentBudgetAndDomainCapacity(t *testing.T) {
	var active, peak, calls atomic.Int32
	n := newNetwork(publicClient(), 6)
	fastGate(n, orcid, "faculty.example.edu")
	n.client.Transport = testTransport(func(r *http.Request) (*http.Response, error) {
		calls.Add(1)
		x := active.Add(1)
		for high := peak.Load(); x > high; high = peak.Load() {
			if peak.CompareAndSwap(high, x) {
				break
			}
		}
		time.Sleep(5 * time.Millisecond)
		active.Add(-1)
		return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {"text/html"}}, Body: io.NopCloser(strings.NewReader("content"))}, nil
	})
	done := make(chan error, 20)
	for range 20 {
		go func() { _, _, err := n.get(context.Background(), "https://faculty.example.edu/", true); done <- err }()
	}
	for range 20 {
		if err := <-done; err != nil && !errors.Is(err, errBudget) {
			t.Fatal(err)
		}
	}
	if calls.Load() != 6 || peak.Load() > 2 || n.pages.Load() != 6 {
		t.Error("lost budget or exceeded domain concurrency")
	}
}

func TestCooldownSurvivesProcessBoundary(t *testing.T) {
	store, reopen := localStore(t)
	var calls atomic.Int32
	client := publicClient()
	client.Transport = testTransport(func(r *http.Request) (*http.Response, error) {
		calls.Add(1)
		res, _ := response(429, "application/json", "")
		res.Header.Set("Retry-After", "90")
		return res, nil
	})
	for range 2 {
		n := newNetwork(client, 2)
		n.cooldowns = store
		if _, _, err := n.get(context.Background(), "https://"+alex+"/works", false); !errors.Is(err, errLimit) {
			t.Fatalf("unexpected limit error %v", err)
		}
		store = reopen()
	}
	if calls.Load() != 1 {
		t.Error("restart did not observe Retry-After")
	}
}
