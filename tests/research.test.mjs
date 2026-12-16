import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contactOnPage, isPublicAddress } from '../src/main/research.ts'
test('contact verification requires exact visible address, rejects substring and script-only', () => {
  assert.equal(
    contactOnPage('<a href="mailto:prof@example.edu">Email</a>', 'prof@example.edu'),
    true
  )
  assert.equal(contactOnPage('notprof@example.edu', 'prof@example.edu'), false)
  assert.equal(contactOnPage('<script>"prof@example.edu"</script>', 'prof@example.edu'), false)
  assert.equal(contactOnPage('prof&#64;example.edu', 'prof@example.edu'), true)
})
test('public page fetch rejects private, local and mapped IP addresses', () => {
  for (const ip of [
    '127.0.0.1',
    '10.2.0.3',
    '192.168.1.1',
    '169.254.169.254',
    '::1',
    '::ffff:127.0.0.1',
    'fc00::1'
  ])
    assert.equal(isPublicAddress(ip), false, ip)
  assert.equal(isPublicAddress('142.250.1.1'), true)
})

test('university redirects follow a bounded public HTTPS path only', async () => {
  const { universityRedirect } = await import('../src/main/research.ts')
  assert.equal(
    universityRedirect('https://example.edu/old', '/faculty/prof', 0),
    'https://example.edu/faculty/prof'
  )
  assert.throws(() => universityRedirect('https://example.edu/old', 'http://127.0.0.1/secret', 0))
  assert.throws(() => universityRedirect('https://example.edu/old', 'https://example.com', 0))
  assert.throws(() => universityRedirect('https://example.edu/old', '/again', 3))
})

test('research claims require literal visible evidence and explicit high-school eligibility', async () => {
  const { supportedResearchClaims } = await import('../src/main/research.ts')
  const quote = 'Our laboratory studies urban water quality and machine learning.'
  const eligibility = 'High school students are welcome to apply.'
  const page = `<p>${quote}</p><p>${eligibility}</p><script>Guaranteed acceptance for all students.</script>`
  assert.equal(supportedResearchClaims(page, quote, eligibility).sourceExcerpt, quote)
  assert.equal(supportedResearchClaims(page, quote, eligibility).eligibility, eligibility)
  assert.equal(
    supportedResearchClaims(
      page,
      'Invented scientific research',
      'Guaranteed acceptance for all students.'
    ).sourceExcerpt,
    undefined
  )
  assert.match(
    supportedResearchClaims(page, quote, 'All students are accepted.').eligibility,
    /Not confirmed/
  )
})
