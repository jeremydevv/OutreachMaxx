package main

import (
	"bytes"
	"context"
	"errors"
	bolt "go.etcd.io/bbolt"
	"os"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestCacheReopensAndAuthenticatesEntries(t *testing.T) {
	s, reopen := localStore(t)
	const needle = "synthetic-sensitive-term"
	const key = "private-filter-or-url"
	s.write(key, needle, freshness)
	var out string
	if !s.read(key, &out) || out != needle {
		t.Fatal("cannot read saved entry")
	}
	b, err := os.ReadFile(s.db.Path())
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(b, []byte(needle)) || bytes.Contains(b, []byte(key)) {
		t.Fatal("raw data in cache")
	}
	s = reopen()
	if !s.read(key, &out) || s.read("different", &out) {
		t.Fatal("entry lost or returned under another key")
	}
	for _, i := range []int{7, 9, 22} {
		s.write(key, needle, freshness)
		err := s.db.Update(func(tx *bolt.Tx) error {
			b := tx.Bucket(bucket)
			k := s.id(key)
			v := bytes.Clone(b.Get(k))
			v[i] ^= 1
			return b.Put(k, v)
		})
		if err != nil {
			t.Fatal(err)
		}
		if s.read(key, &out) {
			t.Fatal("tampered entry was used")
		}
	}
	s.write("large", string(bytes.Repeat([]byte{'a'}, maxEntry+1)), freshness)
	if s.read("large", &out) {
		t.Fatal("oversize entry stored")
	}
}
func TestCacheAgeRefreshAndUnavailable(t *testing.T) {
	s, _ := localStore(t)
	now := time.Now().Truncate(time.Second)
	s.now = func() time.Time { return now }
	m := &memo{store: s}
	ctx := context.Background()
	calls := 0
	broken := true
	load := func() (int, time.Duration, error) {
		calls++
		if broken {
			return 0, 0, errSource
		}
		return calls, 15 * time.Minute, nil
	}
	if _, err := cached(ctx, m, "key", load); !errors.Is(err, errSource) {
		t.Fatal("lost failure")
	}
	broken = false
	for _, want := range []int{2, 2} {
		if v, err := cached(ctx, m, "key", load); err != nil || v != want {
			t.Fatal("failed requests must not be cached")
		}
	}
	now = now.Add(15 * time.Minute)
	if v, _ := cached(ctx, m, "key", load); v != 3 {
		t.Fatal("stale response")
	}
	m.refresh = true
	if v, _ := cached(ctx, m, "key", load); v != 4 {
		t.Fatal("refresh ignored")
	}
	m.refresh = false
	if v, _ := cached(ctx, m, "key", load); v != 4 {
		t.Fatal("refresh not persisted")
	}
	canceled, stop := context.WithCancel(ctx)
	stop()
	if _, err := cached(canceled, m, "key", load); !errors.Is(err, context.Canceled) {
		t.Fatal("canceled lookup continued")
	}
}
func TestSingleflightSharesOneConcurrentLookup(t *testing.T) {
	s, _ := localStore(t)
	m := &memo{store: s}
	var count atomic.Int32
	var group sync.WaitGroup
	for range 12 {
		group.Go(func() {
			n, err := cached(context.Background(), m, "same", func() (int, time.Duration, error) {
				count.Add(1)
				time.Sleep(4 * time.Millisecond)
				return 42, time.Hour, nil
			})
			if n != 42 || err != nil {
				t.Error("wrong shared response")
			}
		})
	}
	group.Wait()
	if count.Load() != 1 {
		t.Errorf("expected one lookup got %d", count.Load())
	}
}

func TestReopenAndMaintenanceRespectExpiryAndCooldown(t *testing.T) {
	s, reopen := localStore(t)
	now := time.Now().Truncate(time.Second)
	s.now = func() time.Time { return now }
	s.write("short", "test", time.Minute)
	s.write("long", string(bytes.Repeat([]byte{'X'}, 8192)), freshness)
	s.write("cooldown:example.edu", 42, time.Hour)
	lastTransaction := func() int {
		var n int
		if err := s.db.View(func(tx *bolt.Tx) error { n = tx.ID(); return nil }); err != nil {
			t.Fatal(err)
		}
		return n
	}
	before := lastTransaction()
	s = reopen()
	if before != lastTransaction() {
		t.Error("ordinary reopen committed a write")
	}
	s.now = func() time.Time { return now }
	now = now.Add(2 * time.Minute)
	var text string
	if s.read("short", &text) || !s.read("long", &text) {
		t.Fatal("expiry between sweeps")
	}
	now = now.Add(20 * time.Minute)
	if err := s.maintain(highWater); err != nil {
		t.Fatal(err)
	}
	if err := s.db.View(func(tx *bolt.Tx) error {
		if tx.Bucket(bucket).Get(s.id("short")) != nil {
			t.Error("expired key not pruned")
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if !s.read("long", &text) {
		t.Fatal("purged a fresh record")
	}
	if err := s.maintain(1); err != nil {
		t.Fatal(err)
	}
	var value int
	if s.read("long", &text) || !s.read("cooldown:example.edu", &value) || value != 42 {
		t.Error("rotation must retain host limits only")
	}
}
