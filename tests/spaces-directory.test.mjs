import assert from 'node:assert/strict'
import { test } from 'node:test'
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
