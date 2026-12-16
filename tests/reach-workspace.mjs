// The actual desktop service and SQLite writer with a temporary store, synthetic
// results, and identity encryption in place of the OS keychain. No model or mail.
import { harness } from './fixtures/desk-service.mjs'
import { rm, writeFile, mkdir } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import assert from 'node:assert/strict'

async function trial(size, limit) {
  const { mod, fixture, directory } = await harness({ legacyReciprocal: false })
  try {
    const db = new DatabaseSync(join(directory, 'outreach.sqlite'))
    const stmt = db.prepare("INSERT INTO records(kind,id,value) VALUES('prospects',?,?)")
    db.exec('BEGIN')
    for (let i = 1; i <= size; i++) {
      const record = {
        id: 'starter-' + i,
        name: 'Synthetic Faculty ' + i,
        projectId: 'default',
        institution: 'Sample University',
        email: 'starter' + i + '@example.edu',
        sourceUrl: 'https://example.edu/person/' + i,
        origin: 'research',
        summary: 'Public university contact.',
        verified: true,
        sourceExcerpt: 'Synthetic research biography. '.repeat(8),
        checkedAt: '2026-01-01T00:00:00Z'
      }
      stmt.run(record.id, Buffer.from(JSON.stringify(record)))
    }
    db.exec('COMMIT')
    db.close()
    assert.equal((await mod.getDesk()).prospects.length, size + 1)
    fixture.facultyPages = Array.from({ length: limit }, (_, i) => ({
      name: 'Professor ' + i,
      institution: 'Example University',
      url: 'https://example.edu/profile/' + i,
      emails: ['prof' + i + '@example.edu'],
      researchExcerpt: 'Water research.'
    }))
    let visibleAt,
      notifications = 0
    const refreshes = []
    mod.onDeskChange(() => {
      notifications++
      refreshes.push(
        mod.getDesk().then((s) => {
          if (s.prospects.length > size + 1) visibleAt ??= performance.now()
        })
      )
    })
    const start = performance.now()
    const result = await mod.performAction({
      type: 'research',
      projectId: 'default',
      query: 'water',
      institution: '',
      location: '',
      remote: false,
      limit
    })
    await Promise.all(refreshes)
    const total = performance.now() - start
    assert.ok(visibleAt !== undefined)
    assert.equal(result.prospects.length, size + limit + 1)
    assert.equal(new Set(result.prospects.map((p) => p.email)).size, size + limit + 1)
    assert.equal(result.searches.at(-1).candidateIds.length, limit)
    assert.equal(fixture.sends.length, 0)
    return { first: visibleAt - start, total, notifications }
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
}
const samples = []
for (let i = 0; i < 7; i++) samples.push(await trial(2000, 50))
const summary = {
  hardware: process.arch,
  node: process.version,
  records: 2000,
  incoming: 50,
  trials: samples.length
}
for (const key of ['first', 'total', 'notifications']) {
  const a = samples.map((s) => s[key]).sort((x, y) => x - y)
  summary[key] = {
    min: +a[0].toFixed(2),
    median: +a[Math.floor(a.length / 2)].toFixed(2),
    max: +a.at(-1).toFixed(2)
  }
}
await mkdir('artifacts', { recursive: true })
await writeFile('artifacts/reach-workspace.json', JSON.stringify(summary, null, 2) + '\n')
console.log(summary)
assert.ok(
  summary.notifications.median < summary.incoming / 2,
  'Rapid incoming contacts triggered a full refresh per event'
)
