import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setupReach, water } from './reach-support.mjs'
const { runReach, prepareQuery, verifyFacultyProfile, runtime, scratch, cleanup } =
  await setupReach()
try {
  const manual = (html) =>
    verifyFacultyProfile(
      runtime.directory,
      html,
      'https://example.edu/people/reed',
      'Jordan Reed',
      'Example University',
      'jreed@example.edu'
    )
  assert.equal(
    await manual(
      '<article><h1>Professor Jordan Reed</h1><p>Example University · jreed@example.edu</p></article>'
    ),
    true
  )
  assert.equal(
    await manual(
      '<article><h1>Professor Jordan Reed</h1>Example University</article><article><h1>Professor Joseph Reed</h1>Example University jreed@example.edu</article>'
    ),
    false
  )
  const fields = prepareQuery(
    { ...water, profile: 'personal note', privateField: true },
    { limit: 5, accessToken: 'fixture' }
  )
  assert.equal('profile' in fields, false)
  assert.equal('accessToken' in fields, false)
  for (const invalid of [
    { topics: 'person@example.edu' },
    { institution: 'A,B,C,D' },
    { keywords: 'https://invalid.example.org/' }
  ]) {
    assert.throws(() => prepareQuery({ ...water, ...invalid }, { limit: 10 }))
  }
  const seen = [],
    signal = new AbortController().signal
  const updates = []
  const first = await runReach(runtime, water, { limit: 5 }, signal, (ev) => {
    updates.push(ev.type)
    for (const r of ev.rows ?? []) {
      assert.ok(r.evidence.emailConfirmed && r.evidence.roleConfirmed)
      seen.push(createHash('sha256').update(r.email).digest('hex'))
    }
  })
  assert.equal(first.stage, 'target')
  assert.ok(first.persistent)
  assert.equal(first.pageReads, 1)
  assert.equal(updates[0], 'progress')
  assert.ok(updates.indexOf('contacts') < updates.indexOf('done'))
  assert.equal(seen.length, 5)
  const next = []
  const second = await runReach(runtime, water, { limit: 4, seen }, signal, (ev) =>
    next.push(...(ev.rows ?? []))
  )
  assert.equal(second.pageReads, 0)
  assert.equal(second.skipped, 5)
  assert.equal(next.length, 4)
  assert.equal(next.filter((p) => !p.evidence.emailConfirmed).length, 1)
  assert.ok(next.every((r) => !seen.includes(createHash('sha256').update(r.email).digest('hex'))))
  assert.ok(!(await readFile(runtime.cache.path)).includes(Buffer.from('@ufl.edu')))
  const controller = new AbortController()
  let accepted = 0
  await assert.rejects(
    runReach(runtime, water, { limit: 20 }, controller.signal, (ev) => {
      if (ev.type === 'contacts') {
        accepted += ev.rows.length
        controller.abort()
      }
    }),
    /stopped/
  )
  assert.equal(accepted, 9)
  const partial = await runReach(runtime, water, { limit: 20 }, signal, () => {})
  assert.equal(partial.stage, 'partial')
  assert.equal(partial.found, 9)
  assert.match(partial.unavailable.join(' '), /rate limited/)
  await assert.rejects(
    runReach({ directory: join(scratch, 'missing') }, water, { limit: 1 }, signal, () => {}),
    /could not start/
  )
  console.log(
    'PASS Electron host protocol, real Go and Rust, restart, exclusion, protected cache, stop, partial results and missing helper'
  )
} finally {
  await cleanup()
}
