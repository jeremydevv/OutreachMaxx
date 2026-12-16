import assert from 'node:assert/strict'
import { test } from 'node:test'
import { searchDirectories, discoveryKey } from '../src/main/directories.ts'
test('directory APIs return sourced authors and institutions without inventing email addresses or eligibility', async () => {
  const original = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url) => {
    calls.push(String(url))
    if (url.hostname === 'api.ror.org')
      return Response.json({
        items: [
          {
            id: 'https://ror.org/test',
            names: [{ value: 'Example University', types: ['ror_display'] }],
            locations: [{ geonames_details: { name: 'Tampa', country_name: 'United States' } }],
            links: [{ type: 'website', value: 'https://example.edu' }]
          }
        ]
      })
    if (url.hostname === 'api.openalex.org')
      return Response.json({
        results: [
          {
            display_name: 'Urban water research',
            doi: 'https://doi.org/test',
            publication_year: 2025,
            authorships: [
              {
                author: { id: 'https://openalex.org/A1', display_name: 'Test Researcher' },
                institutions: [{ display_name: 'Example University' }]
              }
            ]
          }
        ]
      })
    return Response.json({
      message: {
        items: [
          {
            title: ['Related research'],
            DOI: '10.1/test',
            author: [
              { given: 'Test', family: 'Researcher', affiliation: [{ name: 'Example University' }] }
            ]
          }
        ]
      }
    })
  }
  try {
    const result = await searchDirectories({
      query: 'water quality',
      institution: 'Example University',
      location: 'Florida',
      remote: true
    })
    assert.equal(calls.length, 3)
    assert.equal(result.people.length, 1)
    assert.equal(result.people[0].works.length, 2)
    assert.equal(result.people[0].email, undefined)
    assert.equal(result.people[0].eligibility, undefined)
    assert.equal(result.institutions[0].url, 'https://example.edu')
    assert.ok(result.providers.every((p) => p.status === 'Available'))
  } finally {
    globalThis.fetch = original
  }
})
test('directory failure retains usable results from other providers', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async (url) =>
    url.hostname === 'api.openalex.org'
      ? new Response('', { status: 429 })
      : Response.json({ message: { items: [] } })
  try {
    const result = await searchDirectories({
      query: 'water',
      institution: '',
      location: '',
      remote: false
    })
    assert.ok(
      result.providers.some((p) => p.name === 'OpenAlex' && p.status.includes('Rate limited'))
    )
    assert.ok(result.providers.some((p) => p.name === 'Crossref' && p.status === 'Available'))
  } finally {
    globalThis.fetch = original
  }
})
test('cache keys normalize keywords and retain distinct targeting filters', () => {
  const filters = { query: 'Water', institution: '', location: 'Florida', remote: false }
  assert.equal(discoveryKey(filters), discoveryKey({ ...filters, query: ' water ' }))
  assert.notEqual(
    discoveryKey(filters),
    discoveryKey({ ...filters, targets: 'Specific Researcher' })
  )
})
