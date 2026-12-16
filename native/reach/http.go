package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/text/encoding/charmap"
	"golang.org/x/time/rate"
)

var (
	university = regexp.MustCompile(`(?i)^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:edu|(?:ac|edu)\.[a-z]{2})$`)
	errURL     = errors.New("not a public university URL")
	errSource  = errors.New("source unavailable")
	errLimit   = errors.New("source rate limited")
	errBudget  = errors.New("lookup budget reached")
)

const (
	alex  = "api.openalex.org"
	cross = "api.crossref.org"
	orcid = "pub.orcid.org"
	ifas  = "directory.ifas.ufl.edu"
)

func universityURL(raw string) (*url.URL, error) {
	u, e := url.Parse(raw)
	if e != nil || len(raw) > 2000 || u.Scheme != "https" || u.User != nil || u.Host != u.Hostname() || !university.MatchString(u.Hostname()) {
		return nil, errURL
	}
	u.Host = strings.ToLower(u.Host)
	u.Fragment = ""
	return u, nil
}

var reserved = []netip.Prefix{
	netip.MustParsePrefix("100.64.0.0/10"), netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("192.0.2.0/24"), netip.MustParsePrefix("192.88.99.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"), netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"), netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("2001:db8::/32"), netip.MustParsePrefix("2002::/16"),
	netip.MustParsePrefix("2001::/23"),
}

func publicAddress(a netip.Addr) bool {
	a = a.Unmap()
	if !a.IsGlobalUnicast() || a.IsPrivate() || a.Zone() != "" {
		return false
	}
	if a.Is6() && !netip.MustParsePrefix("2000::/3").Contains(a) {
		return false
	}
	for _, p := range reserved {
		if p.Contains(a) {
			return false
		}
	}
	return true
}

// Dial only a checked answer. Using the original hostname for TLS keeps normal
// certificate validation while avoiding a second DNS lookup.
func dialPublic(ctx context.Context, network, addr string) (net.Conn, error) {
	host, port, e := net.SplitHostPort(addr)
	if e != nil || port != "443" {
		return nil, errURL
	}
	ips, e := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if e != nil || len(ips) == 0 {
		return nil, errSource
	}
	for _, ip := range ips {
		if !publicAddress(ip) {
			return nil, errURL
		}
	}
	d := net.Dialer{Timeout: 3 * time.Second}
	for _, ip := range ips {
		c, e := d.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
		if e == nil {
			return c, nil
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
	}
	return nil, errSource
}
func publicClient() *http.Client {
	return &http.Client{Transport: &http.Transport{DialContext: dialPublic, ForceAttemptHTTP2: true,
		MaxIdleConns: 12, MaxConnsPerHost: 3, MaxIdleConnsPerHost: 3, IdleConnTimeout: 20 * time.Second,
		TLSHandshakeTimeout: 6 * time.Second, ResponseHeaderTimeout: 7 * time.Second, MaxResponseHeaderBytes: 128 << 10},
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }}
}

type domainGate struct {
	limiter *rate.Limiter
	slots   chan struct{}
	until   time.Time
}
type network struct {
	client     *http.Client
	cooldowns  *storage
	mu         sync.Mutex
	gates      map[string]*domainGate
	api, pages atomic.Int32
	remaining  atomic.Int32
}

func newNetwork(c *http.Client, budget int) *network {
	n := &network{client: c, gates: make(map[string]*domainGate)}
	n.remaining.Store(int32(budget))
	return n
}
func (n *network) gate(host string) (*domainGate, error) {
	n.mu.Lock()
	defer n.mu.Unlock()
	g := n.gates[host]
	if g == nil {
		r, parallel := rate.Limit(2), 2
		switch host {
		case orcid:
			r, parallel = 8, 3
		case alex:
			r, parallel = 4, 3
		case cross:
			r, parallel = 1, 1
		}
		g = &domainGate{limiter: rate.NewLimiter(r, 1), slots: make(chan struct{}, parallel)}
		var until int64
		if n.cooldowns.read("cooldown:"+host, &until) {
			g.until = time.UnixMilli(until)
		}
		n.gates[host] = g
	}
	if time.Now().Before(g.until) {
		return nil, errLimit
	}
	return g, nil
}
func retryDelay(raw string) time.Duration {
	if v, err := strconv.Atoi(raw); err == nil && v >= 0 && v <= 86400 {
		return time.Duration(v) * time.Second
	}
	if then, err := http.ParseTime(raw); err == nil {
		return max(0, time.Until(then))
	}
	return 2 * time.Second
}
func (n *network) get(ctx context.Context, addr string, html bool) ([]byte, string, error) {
	local, e := url.Parse(addr)
	if e != nil || local.Scheme != "https" || local.User != nil || local.Host != local.Hostname() {
		return nil, "", errURL
	}
	if html {
		local, e = universityURL(addr)
		if e != nil {
			return nil, "", e
		}
	} else {
		switch local.Host {
		case orcid, alex, cross:
		default:
			return nil, "", errURL
		}
	}
	for redirects, attempt := 0, 0; redirects <= 3; {
		if ctx.Err() != nil {
			return nil, "", ctx.Err()
		}
		data, header, code, err := n.read(ctx, local, html)
		if err != nil {
			return nil, "", err
		}
		if code == http.StatusOK {
			return data, local.String(), nil
		}
		if code >= 300 && code < 400 && html && header.Get("Location") != "" {
			next, e := local.Parse(header.Get("Location"))
			if e != nil {
				return nil, "", errURL
			}
			local, e = universityURL(next.String())
			if e != nil {
				return nil, "", errURL
			}
			redirects++
			continue
		}
		if code == 429 {
			return nil, "", errLimit
		}
		if attempt == 0 && (code == 502 || code == 503 || code == 504) {
			wait := 300 * time.Millisecond
			if raw := header.Get("Retry-After"); raw != "" {
				wait = retryDelay(raw)
			}
			if wait > 2*time.Second {
				return nil, "", errSource
			}
			select {
			case <-ctx.Done():
				return nil, "", ctx.Err()
			case <-time.After(wait):
			}
			attempt++
			continue
		}
		return nil, "", errSource
	}
	return nil, "", errURL
}
func (n *network) read(ctx context.Context, u *url.URL, html bool) ([]byte, http.Header, int, error) {
	g, err := n.gate(u.Host)
	if err != nil {
		return nil, nil, 0, err
	}
	select {
	case g.slots <- struct{}{}:
		defer func() { <-g.slots }()
	case <-ctx.Done():
		return nil, nil, 0, ctx.Err()
	}
	if err = g.limiter.Wait(ctx); err != nil {
		return nil, nil, 0, err
	}
	if _, err = n.gate(u.Host); err != nil {
		return nil, nil, 0, err
	}
	if ctx.Err() != nil {
		return nil, nil, 0, ctx.Err()
	}
	if n.remaining.Add(-1) < 0 {
		return nil, nil, 0, errBudget
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, nil, 0, errURL
	}
	req.Header.Set("User-Agent", "OutreachMaxx/0.3 (public academic directory lookup)")
	limit := int64(4 << 20)
	if html {
		req.Header.Set("Accept", "text/html")
		limit = 2_000_000
		n.pages.Add(1)
	} else {
		req.Header.Set("Accept", "application/json")
		n.api.Add(1)
	}
	resp, err := n.client.Do(req)
	if err != nil {
		return nil, nil, 0, errSource
	}
	defer resp.Body.Close()
	retry := resp.Header.Get("Retry-After")
	if resp.StatusCode == 429 || resp.StatusCode == 503 && retry != "" && retryDelay(retry) > 2*time.Second {
		wait := min(24*time.Hour, max(2*time.Second, retryDelay(retry)))
		n.mu.Lock()
		until := time.Now().Add(wait)
		if until.After(g.until) {
			g.until = until
			n.cooldowns.write("cooldown:"+u.Host, until.UnixMilli(), wait+time.Second)
		}
		n.mu.Unlock()
	}
	if resp.StatusCode != 200 {
		return nil, resp.Header, resp.StatusCode, nil
	}
	kind, params, _ := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	if html && kind != "text/html" && kind != "application/xhtml+xml" {
		return nil, nil, 0, errSource
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || int64(len(data)) > limit {
		return nil, nil, 0, errSource
	}
	if html && (strings.EqualFold(params["charset"], "iso-8859-1") || strings.EqualFold(params["charset"], "windows-1252")) {
		data, err = charmap.Windows1252.NewDecoder().Bytes(data)
		if err != nil || int64(len(data)) > limit {
			return nil, nil, 0, errSource
		}
	}
	return data, nil, 200, nil
}
func (n *network) json(ctx context.Context, addr string, out any) error {
	b, _, e := n.get(ctx, addr, false)
	if e != nil {
		return e
	}
	if json.Unmarshal(b, out) != nil {
		return errSource
	}
	return nil
}
