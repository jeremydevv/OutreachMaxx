package main

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	bolt "go.etcd.io/bbolt"
	"golang.org/x/sync/singleflight"
)

// The file contains bounded, authenticated directory metadata and small contact
// facts. No HTML, profile, private notes, correspondence or model output.
const cacheFormat = "reach-v1"

// Invalidate derived rows and their page positions together whenever
// extraction rules change. Provider metadata and cooldowns stay usable.
const evidenceRevision = 3
const maxEntry = 768 * 1024
const highWater = 48 << 20

var bucket = []byte(cacheFormat)

type storage struct {
	db     *bolt.DB
	key    []byte
	seal   cipher.AEAD
	now    func() time.Time
	failed atomic.Bool
}

func openStorage(path string, key []byte, now func() time.Time) (*storage, error) {
	if len(key) != 32 || !filepath.IsAbs(path) {
		return nil, errors.New("invalid local store")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	seal, err := cipher.NewGCMWithRandomNonce(block)
	if err != nil {
		return nil, err
	}
	if err = os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return nil, err
	}
	db, err := bolt.Open(path, 0600, &bolt.Options{Timeout: 400 * time.Millisecond})
	if err != nil {
		return nil, err
	}
	s := &storage{db: db, key: key, seal: seal, now: now}
	if err = s.maintain(highWater); err != nil {
		db.Close()
		return nil, err
	}
	return s, nil
}

// Every read checks its own authenticated expiry. A repeated query should not
// need to scan the entire cache or sync an empty transaction. The sequence on
// the limits bucket records the last sweep, never a user or search identifier.
var limitsBucket = []byte("host-limits-v1")

func dataBucket(key string) []byte {
	if strings.HasPrefix(key, "cooldown:") {
		return limitsBucket
	}
	return bucket
}
func (s *storage) maintain(threshold int) error {
	now := s.now().Unix()
	var due, reset bool
	if err := s.db.View(func(tx *bolt.Tx) error {
		b, limits := tx.Bucket(bucket), tx.Bucket(limitsBucket)
		if b == nil || limits == nil {
			due = true
			return nil
		}
		last := int64(limits.Sequence())
		due = last <= 0 || last > now || now-last >= 15*60
		// Freed pages are reused by bbolt. Inspect the actual live bytes only
		// when the database is large enough to hit the threshold.
		reset = tx.Size() >= int64(threshold) && b.Stats().LeafInuse > threshold
		return nil
	}); err != nil || (!due && !reset) {
		return err
	}
	return s.db.Update(func(tx *bolt.Tx) error {
		if reset {
			if err := tx.DeleteBucket(bucket); err != nil {
				return err
			}
		}
		for _, name := range [][]byte{bucket, limitsBucket} {
			b, err := tx.CreateBucketIfNotExists(name)
			if err != nil {
				return err
			}
			c := b.Cursor()
			var expired [][]byte
			for k, v := c.First(); k != nil; k, v = c.Next() {
				if len(v) < 8 || int64(binary.BigEndian.Uint64(v[:8])) <= now {
					expired = append(expired, append([]byte(nil), k...))
				}
			}
			for _, k := range expired {
				if err = b.Delete(k); err != nil {
					return err
				}
			}
		}
		return tx.Bucket(limitsBucket).SetSequence(uint64(now))
	})
}

func (s *storage) healthy() bool { return s != nil && !s.failed.Load() }
func (s *storage) id(k string) []byte {
	mac := hmac.New(sha256.New, s.key)
	mac.Write(bucket)
	mac.Write([]byte(k))
	return mac.Sum(nil)
}
func (s *storage) read(key string, out any) bool {
	if !s.healthy() {
		return false
	}
	id := s.id(key)
	var buf []byte
	err := s.db.View(func(tx *bolt.Tx) error {
		v := tx.Bucket(dataBucket(key)).Get(id)
		if len(v) < 8+s.seal.Overhead() || len(v) > maxEntry+8+s.seal.Overhead() || int64(binary.BigEndian.Uint64(v[:8])) <= s.now().Unix() {
			return nil
		}
		plain, e := s.seal.Open(nil, nil, v[8:], append(id, v[:8]...))
		if e == nil {
			buf = plain
		}
		return nil
	})
	return err == nil && len(buf) > 0 && json.Unmarshal(buf, out) == nil
}
func (s *storage) write(key string, value any, ttl time.Duration) {
	if !s.healthy() {
		return
	}
	buf, e := json.Marshal(value)
	if e != nil || len(buf) > maxEntry {
		return
	}
	id := s.id(key)
	stamp := binary.BigEndian.AppendUint64(nil, uint64(s.now().Add(ttl).Unix()))
	data := s.seal.Seal(stamp, nil, buf, append(id, stamp...))
	if err := s.db.Update(func(tx *bolt.Tx) error { return tx.Bucket(dataBucket(key)).Put(id, data) }); err != nil {
		s.failed.Store(true)
	}
}

type memo struct {
	store   *storage
	hits    atomic.Int32
	group   singleflight.Group
	local   sync.Map
	refresh bool
}

// Unsuccessful requests are never negative-cache entries. Successful empty
// responses use a shorter TTL. Cache keys exclude batch size and local history.
func cached[T any](ctx context.Context, m *memo, key string, load func() (T, time.Duration, error)) (T, error) {
	var zero T
	if ctx.Err() != nil {
		return zero, ctx.Err()
	}
	v, e, _ := m.group.Do(key, func() (any, error) {
		// For an explicit refresh, ignore older disk results exactly once
		// per key. Within a run, callers still share successes and empty lists.
		if hit, ok := m.local.Load(key); ok {
			m.hits.Add(1)
			return hit, nil
		}
		var value T
		if !m.refresh && m.store.read(key, &value) {
			m.hits.Add(1)
			return value, nil
		}
		fresh, ttl, err := load()
		if err == nil && ttl > 0 && ctx.Err() == nil {
			if m.refresh || !m.store.healthy() {
				m.local.Store(key, fresh)
			}
			m.store.write(key, fresh, ttl)
		}
		return fresh, err
	})
	if e != nil {
		return zero, e
	}
	return v.(T), nil
}
