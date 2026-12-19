import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const { outputFiles } = await build({
  entryPoints: ['src/renderer/src/spaces/model.ts'],
  platform: 'node',
  format: 'esm',
  bundle: true,
  write: false,
  define: { 'import.meta.env.MODE': '"unit"' }
})
const { contactFilter, contactMatches } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
)

function contact(i) {
  return {
    id: String(i),
    name: i === 1999 ? 'María Example' : 'Example ' + i,
    email: 'person-' + i + '@example.test',
    org: 'Laboratory ' + (i % 10),
    role: 'Research assistant',
    area: 'Mathematics',
    source: 'Staff page',
    region: 'East',
    tags: i % 2 ? ['Peer', 'Algebra'] : ['Robotics'],
    ...(i === 1999 && {
      history: 'Exchange year in 大阪',
      otherEmail: 'alternate@example.test',
      phone: '123-test',
      department: 'Geometry',
      website: 'https://example.invalid/staff',
      linkedIn: 'example-linkedin'
    })
  }
}

test('unfiltered and tag-only views never read or normalize personal fields', () => {
  const people = [
    {
      tags: ['School'],
      get name() {
        throw Error('Unexpected field read')
      }
    }
  ]
  const filter = contactFilter(people)
  assert.equal(filter('', ''), people)
  assert.equal(filter('   ,  , ', 'School')[0], people[0])
  assert.equal(filter('', 'Other').length, 0)
  assert.equal(contactMatches(people[0], ''), true)
})

test('the list index preserves search terms, tag intersection and discovery order', () => {
  const people = Object.freeze(Array.from({ length: 2000 }, (_, i) => Object.freeze(contact(i))))
  const filter = contactFilter(people)
  for (const term of [
    'example',
    'ASSISTANT,   algebra',
    'math, geometry',
    '大阪',
    '123-test',
    'example.invalid/staff',
    'alternate@example',
    'example-linkedin',
    'maría,LABORATORY',
    'person-1999',
    'unknown',
    '',
    '  , '
  ]) {
    for (const tag of ['', 'Algebra', 'Robotics']) {
      const matches = people.filter(
        (p) => (!tag || p.tags.includes(tag)) && contactMatches(p, term)
      )
      assert.deepEqual(filter(term, tag), matches)
    }
  }
  assert.deepEqual(
    filter('大阪, MaRÍa', 'Algebra').map((p) => p.id),
    ['1999']
  )
  assert.deepEqual(filter('大阪, MaRÍa', 'Robotics'), [])
  assert.equal(filter('', ''), people)
})

test('a new contact revision or Space has its own search text even with the same contact ID', () => {
  const original = contact(1999)
  const old = contactFilter([original])
  assert.equal(old('maría', '').length, 1)
  const updated = { ...original, name: 'Jordan', history: 'New fieldwork', tags: ['Wildlife'] }
  const next = contactFilter([updated])
  assert.deepEqual(next('Jordan, fieldwork', 'Wildlife'), [updated])
  assert.deepEqual(next('maría', ''), [])
  assert.deepEqual(next('大阪', ''), [])
  assert.deepEqual(next('', 'Algebra'), [])
  assert.deepEqual(old('maría', 'Algebra'), [original])
})
