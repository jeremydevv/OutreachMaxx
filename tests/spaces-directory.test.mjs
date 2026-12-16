import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { build } from 'esbuild'

// Exercise the actual worker adapters with synthetic public records and zero network I/O.
const { outputFiles } = await build({
  stdin: {
    contents:
      "export * from './scripts/spaces-discovery.mjs';export * from './src/renderer/src/spaces/publicResearch';export * from './src/renderer/src/spaces/contactIdentity'",
    resolveDir: process.cwd(),
    loader: 'ts'
  },
  write: false,
  platform: 'node',
  format: 'esm',
  bundle: true
})
const {
  requestFields,
  evidenceRows,
  researchQuery,
  broaderResearch,
  continueResearch,
  matchResearch,
  contactFingerprint,
  onlyNewContacts
} = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64')
)
const space = {
  id: 'a',
  name: 'A',
  people: [],
  role: 'Professors',
  topics: 'Memory',
  location: 'Florida',
  source: 'Faculty directories',
  sender: 'secret'
}
const filters = {
  keywords: 'sleep',
  region: '',
  organization: '',
  minScore: 0,
  exclude: '',
  allTerms: true
}
const query = researchQuery(space, filters)
test('Reach suggestions can be used as a single keyword, role, location or institution', () => {
  for (const name of [
    'topics',
    'skills',
    'roles',
    'institutions',
    'regions',
    'cities',
    'more-cities',
    'smaller-cities'
  ]) {
    const url = new URL('../src/renderer/src/spaces/catalog/' + name + '.tsv', import.meta.url)
    const rows = readFileSync(url, 'utf8').trimEnd().split(/\r?\n/)
    assert.ok(rows.length >= 1000, name)
    for (const row of rows) {
      const value = row.split('\t')[0]
      if (!value || /@|:\/\/|www\.|[,;]|duplicate of/i.test(value))
        assert.fail('Unusable ' + name + ' suggestion: ' + value)
    }
  }
})

test('Research batch topics and universities replace conflicting saved defaults, explicit constraints still apply', () => {
  const saved = {
    ...space,
    goal: 'Research',
    topics: 'test',
    location: 'Tampa (FL), New York City (NY)'
  }
  const batch = {
    ...filters,
    organization: 'Cornell University',
    keywords: 'Computer Science, Machine Learning, Embedded Systems',
    allTerms: false
  }
  const scoped = researchQuery(saved, batch)
  assert.equal(scoped.topics, batch.keywords)
  assert.equal(scoped.locations, '')
  assert.equal(scoped.keywords, '')
  assert.equal(scoped.institution, batch.organization)
  const strict = researchQuery(saved, { ...batch, region: 'New York', allTerms: true })
  assert.equal(strict.locations, 'New York')
  assert.equal(strict.keywords, batch.keywords)
  assert.equal(strict.all, true)
  assert.equal(researchQuery(saved, { ...batch, keywords: '', organization: '' }).topics, 'test')
  assert.equal(researchQuery({ ...saved, goal: 'Job' }, batch).locations, saved.location)
})
test('Broader searches preserve the original institution, role and other restrictions', () => {
  const limits = {
    ...filters,
    organization: 'Cornell University',
    region: 'New York',
    roles: 'Professors',
    keywords: 'Embedded Systems, ML',
    minScore: 85,
    perOrg: 4,
    exclude: 'retired',
    newOnly: true
  }
  const criteria = { ...researchQuery({ ...space, goal: 'Research' }, limits), goal: 'Research' }
  const original = { filters: limits, criteria, progress: { department: 'Computer science' } }
  const any = broaderResearch(original)
  assert.equal(any.label, 'Match any topic')
  assert.deepEqual(any.criteria, { ...criteria, all: false, keywords: '' })
  const department = broaderResearch({ ...original, filters: any.filters, criteria: any.criteria })
  assert.equal(department.label, 'Search Computer science')
  assert.deepEqual(department.filters, { ...limits, allTerms: false, keywords: 'Computer science' })
  assert.deepEqual(department.criteria, { ...any.criteria, topics: 'Computer science' })
  assert.equal(criteria.all, true)
  assert.equal(limits.keywords, 'Embedded Systems, ML')
  for (const invalid of [
    { seen: 2 },
    { error: 'offline' },
    { stopped: true },
    { criteria: { ...criteria, goal: 'Job' } },
    { criteria: { ...criteria, targets: 'Specific Person' } },
    { criteria: department.criteria },
    { criteria: any.criteria, progress: {} }
  ]) {
    assert.equal(broaderResearch({ ...original, ...invalid }), undefined)
  }
})

test('Continuing preserves earlier evidence and deduplicates overlapping pages', () => {
  const previous = { checked: 9, found: 4, papers: [{ url: 'a' }], openings: [{ url: 'b' }] }
  const next = { checked: 5, found: 1, papers: [{ url: 'a' }, { url: 'd' }] }
  assert.deepEqual(continueResearch(previous, next), {
    ...next,
    checked: 14,
    found: 5,
    openings: previous.openings
  })
})
const example = {
  name: 'Tess Example',
  institution: 'Example University',
  url: 'https://health.example.edu/people/tess',
  text: 'Professor Tess Example works on sleep and memory at Example University in Florida.',
  emails: ['tess.example@example.edu']
}
const results = { facultyPages: [example], institutions: [] }
test('The public search receives only explicit criteria and ignores private workspace fields', () => {
  assert.deepEqual(Object.keys(query).sort(), [
    'all',
    'institution',
    'keywords',
    'locations',
    'roles',
    'sources',
    'topics'
  ])
  assert(!JSON.stringify(query).includes('secret'))
  for (const bad of [
    { institution: '1,2,3,4' },
    { keywords: 'https://example.com' },
    { topics: 'person@example.com' },
    { locations: 3 },
    { roles: '' }
  ]) {
    assert.throws(() => requestFields({ ...query, ...bad }))
  }
})
test('A university page must tie a single non-generic address to the named contact', () => {
  const fields = requestFields(query)
  const rows = evidenceRows(results, fields)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].website, example.url)
  assert(!('text' in rows[0]))
  for (const patch of [
    { url: 'https://unrelated.example.com' },
    { url: 'http://example.edu' },
    { emails: ['office@example.edu'] },
    { emails: ['tess@example.edu'] },
    { name: 'Unknown Person' },
    { emails: ['tess.example@other.edu'] },
    { emails: [...example.emails, 'person@example.edu'] },
    { institution: 'Unrelated University' },
    { text: 'Professor Tess Example works at Example University in Florida.' }
  ]) {
    assert.equal(
      evidenceRows({ ...results, facultyPages: [{ ...example, ...patch }] }, fields).length,
      0
    )
  }
  for (const patch of [
    { locations: 'Ohio' },
    { keywords: 'sleep, extra' },
    { institution: 'Another College' },
    { roles: 'Doctors' }
  ])
    assert.deepEqual(evidenceRows(results, requestFields({ ...query, ...patch })), [])
})
test('Search results preserve the source, skip duplicates and respect previous outreach in other Spaces', async () => {
  const [row] = evidenceRows(results, requestFields(query))
  const { matches } = matchResearch([row, row], space, [space], filters, 'Manual')
  assert.equal(matches.length, 1)
  assert.equal(matches[0].decision, 'Needs review')
  const past = { ...matches[0], messages: [{}] }
  assert.equal(
    matchResearch([row], { ...space, people: [past] }, [space], filters, 'Automatic').matches
      .length,
    0
  )
  const prior = { id: 'b', people: [past], name: 'B' }
  const flagged = matchResearch([row], space, [space, prior], filters, 'Automatic').matches[0]
  assert.equal(flagged.previous, 'B')
  assert.equal(flagged.decision, 'Needs review')
  assert.equal(
    matchResearch([row], space, [space, prior], { ...filters, newOnly: true }, 'Automatic').matches
      .length,
    0
  )
  const fingerprint = await contactFingerprint(row)
  assert.equal(
    fingerprint,
    await contactFingerprint({ name: 'Dr. TESS Q. Example', email: ' TESS.EXAMPLE@example.edu ' })
  )
  assert.notEqual(fingerprint, await contactFingerprint({ ...row, email: 'other@example.edu' }))
  const changed = {
    ...past,
    name: 'Correction',
    email: 'editor@example.edu',
    id: 'record',
    fingerprint,
    otherEmail: 'alias@example.edu'
  }
  assert.deepEqual(
    onlyNewContacts(
      [changed],
      [
        { ...matches[0], fingerprint },
        { ...matches[0], email: 'alias@example.edu' }
      ]
    ),
    []
  )
})
