import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setup, ari, bea } from './fixtures/directory-runtime.mjs'
import { digest } from '../worker/auth.js'

const body = { people: [ari] }
const lookup = { query: 'Widget', limit: 6 }
test('a one-time proof binds the session, exact payload, enrolled key and expiry', async (t) => {
  const { call, sign, bucket, db } = await setup(t)
  const proof = await sign(body)
  await call('publish', body, 'A', 403, {})
  await call('publish', body, 'B', 409, proof)
  await call('publish', { people: [bea] }, 'A', 403, proof)
  await call('publish', body, 'A', 403, {
    ...proof,
    'X-Directory-Key': (await sign(body, 'A', 'different'))['X-Directory-Key']
  })
  assert.equal((await bucket.list()).objects.length, 0)
  const created = await call('publish', body, 'A', 200, proof)
  assert.equal(created.items[0].review, 'pending')
  await call('publish', body, 'A', 409, proof)
  const late = await sign(body, 'B')
  await db.prepare('UPDATE directory_challenges SET expires=1').run()
  await call('publish', body, 'B', 409, late)
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM directory_devices').first()).n, 1)
  assert.equal((await bucket.list()).objects.length, 1)
  assert.deepEqual((await call('search', lookup, 'B')).items, [])
})

test('keys cannot be swapped, a duplicate never clears review, and edited facts cannot replace the original', async (t) => {
  const { call, sign, db, bucket, approve } = await setup(t)
  const first = await call('publish', body)
  const { id } = first.items[0]
  const switched = await sign(body, 'A', 'new-key')
  const failure = await call('publish', body, 'A', 409, switched)
  assert.equal(failure.error, 'device_mismatch')
  assert.equal((await call('publish', body, 'B')).items[0].review, 'pending')
  assert.deepEqual((await call('search', lookup, 'B')).items, [])
  await call('publish', { ...body, review: 'published' }, 'A', 400)
  await call('approve', { id }, 'A', 404)
  await approve(id)
  const alt = { people: [{ ...ari, website: ari.website + '/sections' }] }
  assert.equal((await call('publish', alt, 'B')).rejected, 1)
  const found = (await call('search', lookup, 'B')).items
  assert.equal(found.length, 1)
  assert.equal(found[0].website, ari.website)
  assert.equal(found[0].review, 'published')
  assert.equal((await bucket.list()).objects.length, 1)
  const { object_key } = await db.prepare('SELECT object_key FROM directory_profiles').first()
  await bucket.put(object_key, JSON.stringify({ ...found[0], email: 'forged@fixture.edu' }))
  assert.deepEqual((await call('search', lookup, 'B')).items, [])
})

test('repeated signed conflicts pause the device across accounts, without blocking withdrawal or reads', async (t) => {
  const { call, sign, db, approve } = await setup(t)
  const { id } = (await call('publish', body)).items[0]
  await approve(id)
  const withSameDevice = await sign(body, 'B', 'A')
  await call('publish', body, 'B', 200, withSameDevice)
  for (let i = 0; i < 5; i++) {
    const key = i % 2 ? 'B' : 'A'
    const alt = { people: [{ ...ari, website: ari.website + '/sections' }] }
    assert.equal((await call('publish', alt, key, 200, await sign(alt, key, 'A'))).rejected, 1)
  }
  const challenge = {
    publicKey: withSameDevice['X-Directory-Key'],
    checksum: await digest(JSON.stringify(body))
  }
  for (const key of ['A', 'B']) await call('challenge', challenge, key, 429)
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM directory_holds').first()).n, 1)
  assert.deepEqual((await call('search', lookup, 'B')).items, [])
  assert.equal((await call('mine', {}, 'B')).items.length, 1)
  const events = (await db.prepare('SELECT * FROM directory_events').all()).results
  assert.equal(events.length, 5)
  assert.doesNotMatch(JSON.stringify(events), /@|member[01]|widget|https|fixture|[AB]{43}/i)
  await call('withdraw', { ids: [id] }, 'B')
  assert.equal((await call('mine', {}, 'B')).items.length, 0)
  await db.prepare('UPDATE directory_holds SET expires=1').run()
  assert.equal((await call('search', lookup, 'B')).items.length, 1)
})

test('a session from the same account cannot consume a different session’s proof', async (t) => {
  const { call, sign, db } = await setup(t)
  await db
    .prepare("INSERT INTO sessions VALUES(?, 'member0', 'unused', unixepoch()+1200, 'desktop')")
    .bind(await digest('E'.repeat(43)))
    .run()
  const proof = await sign(body)
  await call('publish', body, 'E', 409, proof)
  assert.equal((await call('publish', body, 'A', 200, proof)).items.length, 1)
})

test('a campus outage never counts as a contributor risk signal', async (t) => {
  const { call, sign, db } = await setup(t)
  const input = { people: [{ ...ari, website: ari.website + '/outage' }] }
  await call('publish', input, 'A', 503, await sign(input))
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM directory_events').first()).n, 0)
  assert.equal((await call('publish', body)).items.length, 1)
})
test('a fourth account cannot enroll the same signing key or evict the three existing owners', async (t) => {
  const { call, sign, db } = await setup(t)
  for (const [name, id] of [
    ['E', 'member2'],
    ['F', 'member3']
  ]) {
    await db
      .prepare("INSERT INTO sessions VALUES(?, ?, 'unused', unixepoch()+1200, 'desktop')")
      .bind(await digest(name.repeat(43)), id)
      .run()
  }
  for (const name of ['A', 'B', 'E']) {
    const proof = await sign(body, name, 'shared')
    assert.equal((await call('publish', body, name, 200, proof)).items[0].review, 'pending')
  }
  await call('publish', body, 'F', 429, await sign(body, 'F', 'shared'))
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM directory_devices').first()).n, 3)
  assert.equal(
    (await call('publish', body, 'A', 200, await sign(body, 'A', 'shared'))).items.length,
    1
  )
  assert.deepEqual((await call('search', lookup, 'E')).items, [])
})
test('approval visibility and owner status respect an operator pause without trapping the owner', async (t) => {
  const { call, db, approve } = await setup(t)
  const id = (await call('publish', body)).items[0].id
  await approve(id)
  await db
    .prepare(
      "INSERT INTO directory_holds SELECT device,'operator',unixepoch()+600 FROM directory_devices"
    )
    .run()
  assert.equal((await call('mine')).items[0].review, 'paused')
  assert.deepEqual((await call('search', lookup, 'B')).items, [])
  await call('withdraw', { ids: [id] })
  assert.deepEqual((await call('mine')).items, [])
})
