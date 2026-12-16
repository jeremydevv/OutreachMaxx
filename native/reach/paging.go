package main

import (
	"sort"
	"time"
)

// A checkpoint represents fully checked pages only. It is reusable across batch
// sizes if this workspace still contains every result on those pages. This also
// lets a newly created Space search from the beginning without sharing history.
type checkpoint struct {
	Page  map[string]int
	Known []string
}

func (e *engine) resume() {
	q := e.q
	e.checkpoint = checkpoint{Page: map[string]int{}}
	e.cursorKey = hash("bookmark-v1", evidenceRevision, canonical(q.topics), canonical(q.keywords), canonical(q.locations), canonical(q.roles), canonical(q.targets), canonical(q.orgs), canonical(q.excluded), q.sources, q.All, q.Remote, q.MinScore, q.PerOrg)
	if !e.memo.store.healthy() || q.Refresh || q.PerOrg > 0 || (len(q.seen) == 0 && !q.Deeper) {
		return
	}
	var prior checkpoint
	if !e.memo.store.read(e.cursorKey, &prior) || prior.Page == nil || len(prior.Known) == 0 && !q.Deeper {
		return
	}
	for _, key := range prior.Known {
		if !q.seen[key] {
			return
		}
	}
	for _, key := range prior.Known {
		e.emitted[key] = true
	}
	e.progress.Skipped = len(prior.Known)
	e.checkpoint = prior
}
func (e *engine) savePlace() {
	if !e.memo.store.healthy() || e.q.PerOrg > 0 {
		return
	}
	if !e.q.Refresh && len(e.checkpoint.Page) == 0 {
		return
	}
	known := make([]string, 0, len(e.emitted))
	for key := range e.emitted {
		known = append(known, key)
	}
	sort.Strings(known)
	e.checkpoint.Known = known
	e.memo.store.write(e.cursorKey, e.checkpoint, 15*time.Minute)
}
func (e *engine) advance(key string, page int, more bool) {
	if more {
		e.checkpoint.Page[key] = page + 1
	} else {
		e.checkpoint.Page[key] = -1
	}
}
