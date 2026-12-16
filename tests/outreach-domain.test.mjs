import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  validateProfile,
  parseCandidates,
  validateDraft,
  beginSend,
  finishSend,
  recoverSending
} from '../src/main/outreach-domain.ts'
const candidate = {
  id: 'p1',
  name: 'Professor Example',
  institution: 'Example University',
  email: 'prof@example.edu',
  sourceUrl: 'https://example.edu/faculty',
  summary: 'Water research',
  eligibility: 'Unknown',
  verified: true
}
const draft = {
  id: 'd1',
  candidateId: 'p1',
  to: candidate.email,
  subject: 'Research question',
  body: 'Hello Professor',
  revision: 1,
  status: 'draft',
  createdAt: '2026-10-20',
  updatedAt: '2026-10-20'
}
test('minimal high school profile needs no degree or school', () => {
  assert.equal(
    validateProfile({
      name: 'Alex',
      education: 'High school',
      school: '',
      location: '',
      availability: '',
      interests: ['Water']
    }).name,
    'Alex'
  )
  assert.throws(() => validateProfile({ name: '', interests: [] }), /name|interest/i)
})
test('untrusted candidate JSON cannot self-verify or inject mail headers', () => {
  const results = parseCandidates(JSON.stringify([candidate]))
  assert.equal(results[0].verified, false)
  assert.throws(
    () => parseCandidates(JSON.stringify([{ ...candidate, email: 'a@b.edu\r\nBcc:x@y.com' }])),
    /email/i
  )
  assert.throws(() => parseCandidates('not json'), /research/i)
})
test('send pins exact reviewed revision and verified recipient', () => {
  const sent = beginSend(draft, candidate, 1, 'me@example.com')
  assert.equal(sent.status, 'sending')
  assert.equal(sent.from, 'me@example.com')
  assert.throws(() => beginSend(draft, candidate, 0, 'me@example.com'), /changed/i)
  assert.throws(
    () => beginSend(draft, { ...candidate, verified: false }, 1, 'me@example.com'),
    /verified/i
  )
  assert.throws(
    () => beginSend({ ...draft, to: 'other@example.edu' }, candidate, 1, 'me@example.com'),
    /recipient/i
  )
})
test('double click, sent and uncertain messages cannot be retried', () => {
  for (const status of ['sending', 'sent', 'unknown'])
    assert.throws(
      () => beginSend({ ...draft, status }, candidate, 1, 'me@example.com'),
      /send|sent|hold/i
    )
  assert.equal(recoverSending({ ...draft, status: 'sending' }).status, 'unknown')
})
test('receipt only marks provider acceptance; failure never looks sent', () => {
  assert.equal(
    finishSend({ ...draft, status: 'sending' }, 'accepted', 'provider-id').status,
    'sent'
  )
  assert.equal(finishSend({ ...draft, status: 'sending' }, 'uncertain').status, 'unknown')
  assert.equal(finishSend({ ...draft, status: 'sending' }, 'rejected').status, 'failed')
})
test('draft validation rejects header injection and oversized bodies', () => {
  assert.throws(() => validateDraft({ ...draft, subject: 'Hi\nBcc: other@x.com' }), /subject/i)
  assert.throws(() => validateDraft({ ...draft, body: 'x'.repeat(20001) }), /body/i)
})
