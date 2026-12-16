import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setup, ari, bea, rows } from './fixtures/directory-runtime.mjs'
import { publicFields } from '../worker/faculty-source.js'

test('public profile validation excludes private fields, unexpected hosts and login or tracking links', () => {
  assert.deepEqual(publicFields(ari), ari)
  for (const bad of [
    { note: 'personal' },
    { website: 'https://example.com/user' },
    { email: 'ari@example.com' },
    { website: ari.website + '?ref=private' },
    { website: ari.website + '#contact' },
    { website: 'https://fixture.edu/account/login' },
    { website: 'http://fixture.edu/people/ari' },
    { website: 'https://nobody@fixture.edu/people' },
    { role: 'Intern' },
    { org: 'Company\nName' }
  ])
    assert.equal(publicFields({ ...ari, ...bad }), undefined)
})

test('a split profile is verified only within a single unambiguous faculty article', async (t) => {
  const { call } = await setup(t)
  for (const suffix of [
    'two-headers',
    'other-person',
    'another-article',
    'misattributed',
    'sections'
  ]) {
    const person = { ...ari, website: ari.website + '/' + suffix }
    const result = await call('publish', { people: [person] })
    assert.equal(result.items.length, suffix === 'sections' ? 1 : 0, suffix)
  }
})

test('desktop-only submissions are verified independently, indexed once, attributed privately and removable', async (t) => {
  const { call, db, bucket, approve } = await setup(t)
  for (const key of ['C', 'D', 'X']) await call('mine', {}, key, 401)
  await call('mine', {}, 'A', 403, { Origin: 'https://elsewhere.example' })
  await call('publish', { people: [{ ...ari, notes: 'private' }] }, 'A', 400)
  await call('publish', { people: [ari, ari] }, 'A', 400)
  await call('publish', { people: Array(6).fill(ari) }, 'A', 400)
  await call('search', { query: '*', limit: 2 }, 'A', 400)
  await call('search', { query: 'x'.repeat(12500), limit: 2 }, 'A', 400)
  for (const suffix of ['/ambiguous', '/split', '/hidden', '/private', '/wrong', '/moved']) {
    const response = await call(
      'publish',
      { people: [{ ...ari, website: ari.website + suffix }] },
      ['/ambiguous', '/hidden', '/split'].includes(suffix) ? 'A' : 'B'
    )
    assert.equal(response.rejected, 1, suffix)
  }
  const bad = await call('publish', { people: [{ ...ari, org: 'Other University' }] }, 'B')
  assert.equal(bad.rejected, 1)
  assert.equal((await bucket.list()).objects.length, 0)
  const created = await call('publish', { people: rows })
  assert.equal(created.rejected, 0)
  const [one, two] = created.items
  assert.equal(one.area, 'Neuroscience and memory')
  assert.match(one.id, /^[a-f0-9]{64}$/)
  assert.equal((await bucket.list()).objects.length, 2)
  const search = async (query) => (await call('search', { query, limit: 12 }, 'B')).items
  assert.equal(one.review, 'pending')
  assert.deepEqual(await search('memory'), [])
  await approve(one.id)
  await approve(two.id)
  assert.equal((await search('memory'))[0].id, one.id)
  assert.equal((await search('fixture robotics'))[0].id, two.id)
  assert.equal((await search('Test'))[0].name, bea.name)
  assert.deepEqual(await search('unknown subject'), [])
  const duplicate = await call('publish', { people: [ari] }, 'B')
  assert.equal(duplicate.items[0].id, one.id)
  assert.equal((await bucket.list()).objects.length, 2)
  const shared = await search('fixture')
  assert.equal(shared.length, 2)
  assert.doesNotMatch(
    JSON.stringify(shared),
    /member|private fixture|owner|account|secret|object_key/i
  )
  for (const table of [
    'directory_profiles',
    'directory_terms',
    'directory_contributions',
    'directory_limits'
  ]) {
    const data = await db.prepare('SELECT * FROM ' + table).all()
    assert.doesNotMatch(JSON.stringify(data.results), /@|Widget|neuroscience|member[01]|fixture/i)
  }
  await call('withdraw', { ids: [two.id] }, 'B')
  assert.equal((await search('robotics')).length, 1)
  await call('withdraw', { ids: [one.id] })
  assert.equal((await call('mine')).items.length, 1)
  assert.equal((await call('mine', {}, 'B')).items.length, 1)
  assert.equal((await search('memory')).length, 1)
  await call('withdraw', { ids: [one.id] }, 'B')
  assert.equal((await search('memory')).length, 0)
  assert.equal((await bucket.list()).objects.length, 1)
  await db
    .prepare('INSERT INTO directory_suppressed SELECT mailbox FROM directory_profiles WHERE id=?')
    .bind(two.id)
    .run()
  assert.equal((await search('fixture')).length, 0)
  assert.equal((await bucket.list()).objects.length, 0)
  assert.equal((await call('publish', { people: [bea] })).rejected, 1)
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM directory_terms').first()).n, 0)
})
test('competing writes, expiry, rate limits and independent ownership use real local D1 and R2', async (t) => {
  const { call, db, bucket } = await setup(t)
  const results = await Promise.all(
    ['A', 'B'].map((key) => call('publish', { people: [ari] }, key))
  )
  assert.equal(results[0].items[0].id, results[1].items[0].id)
  assert.equal((await call('mine')).items.length, 1)
  assert.equal((await bucket.list()).objects.length, 1)
  await db.prepare('UPDATE directory_profiles SET expires=1').run()
  assert.deepEqual((await call('mine')).items, [])
  assert.equal((await bucket.list()).objects.length, 0)
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM directory_contributions').first()).n, 0)
  for (let i = 0; i < 12; i++) await call('search', { query: 'memory', limit: 2 })
  await call('search', { query: 'memory', limit: 2 }, 'A', 429)
  await call('search', { query: 'memory', limit: 2 }, 'B')
})
