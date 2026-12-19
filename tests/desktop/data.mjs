import { fixture, launch } from './window.mjs'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const dir = await mkdtemp(join(tmpdir(), 'omx-tauri-records-'))
let app
try {
  await writeFile(join(dir, 'fixture.json'), '{}')
  await fixture(dir)
  app = await launch(dir)
  const result = await app.evaluate(async () => {
    const api = window.outreachmaxx.spaces
    const limit = 10 * 1024 * 1024
    const bytes = Uint8Array.from({ length: limit }, (_, i) => (i * 37 + 9) % 256)
    const start = performance.now()
    const id = await api.storeFile(bytes)
    const transfer = performance.now() - start
    const loaded = await api.readFile(id)
    if (loaded.byteLength !== bytes.length || !loaded.every((n, i) => n === bytes[i]))
      throw Error('Attachment changed')
    let blocked = 0
    for (const invalid of [new Uint8Array(0), new Uint8Array(limit + 1)]) {
      try {
        await api.storeFile(invalid)
      } catch {
        blocked++
      }
    }
    const json = JSON.stringify({
      profile: { name: 'Example' },
      prefs: {},
      spaces: [{ name: 'Test', notes: '🪴'.repeat(68000) }]
    })
    const revision = await api.save({ json, revision: 0, files: [id] })
    return {
      id,
      revision,
      blocked,
      bytes: loaded.byteLength,
      writeMs: Math.round(transfer),
      readMs: Math.round(performance.now() - start - transfer)
    }
  })
  assert.equal(result.blocked, 2)
  assert.equal(result.revision, 1)
  assert.equal(result.bytes, 10 * 1024 * 1024)
  console.log(
    '10 MiB round trip with matching bytes and both size limits enforced',
    result.writeMs + ' ms write'
  )
  await app.control('crash')
  for (let n = 0; n < 80; n++) {
    if (!(await app.send('state')).worker) break
    await new Promise((r) => setTimeout(r, 25))
  }
  const recovered = await app.evaluate(async (id) => {
    const api = window.outreachmaxx.spaces
    const json = JSON.stringify({
      profile: { name: 'Example' },
      prefs: {},
      spaces: [{ name: 'Test', notes: '🪴'.repeat(67999) + '📚' }]
    })
    const revision = await api.save({ revision: 1, json, files: [id] })
    const check = await api.load()
    if (check.saved.json !== json || revision !== 2) throw Error('Interrupted update changed data')
    const loaded = await api.readFile(id)
    if (!loaded.every((n, i) => n === (i * 37 + 9) % 256))
      throw Error('Interrupted update changed file')
    await api.save({ revision, json, files: [] })
    try {
      await api.readFile(id)
    } catch {
      return true
    }
    return false
  }, result.id)
  assert(recovered)
  assert.deepEqual(app.errors, [])
  console.log(
    'Large edit recovered after service loss, attached bytes preserved until explicit removal'
  )
} finally {
  if (app) await app.close()
  await rm(dir, { recursive: true, force: true })
}
