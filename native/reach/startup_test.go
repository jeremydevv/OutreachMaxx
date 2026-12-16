package main

import (
	"bytes"
	"encoding/binary"
	"fmt"
	bolt "go.etcd.io/bbolt"
	"strconv"
	"testing"
	"time"
)

// Seed one temporary database outside the timed interval. Use one transaction to
// avoid charging 20,000 durable writes to a benchmark of opening and reading.
func populatedStore(t testing.TB, entries int) (*storage, func() *storage) {
	t.Helper()
	s, reopen := localStore(t)
	payload := append([]byte{'"'}, bytes.Repeat([]byte{'r'}, 512)...)
	payload = append(payload, '"')
	stamp := binary.BigEndian.AppendUint64(nil, uint64(time.Now().Add(freshness).Unix()))
	if err := s.db.Update(func(tx *bolt.Tx) error {
		b := tx.Bucket(bucket)
		for i := 0; i < entries; i++ {
			id := s.id(strconv.Itoa(i))
			data := s.seal.Seal(bytes.Clone(stamp), nil, payload, append(id, stamp...))
			if err := b.Put(id, data); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	return s, reopen
}

func BenchmarkReopen(b *testing.B) {
	for _, n := range []int{1, 20000} {
		b.Run(fmt.Sprintf("records=%d", n), func(b *testing.B) {
			s, reopen := populatedStore(b, n)
			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				s = reopen()
				var result string
				if !s.read(strconv.Itoa(i%n), &result) || len(result) != 512 {
					b.Fatal("miss")
				}
			}
		})
	}
}
