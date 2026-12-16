import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
const built = await build({
  entryPoints: ['src/main/matching-contract.ts'],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm'
})
const api = await import(
  'data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64')
)
function fixture() {
  return {
    profile: {
      name: 'Fictional Student',
      education: 'High school, age 16',
      school: 'Fictional school',
      location: '',
      availability: 'Four hours weekly',
      interests: ['How does rainwater flow through cities?']
    },
    projects: [{ id: 'p', name: 'Water', goal: 'Study urban runoff' }],
    contextFacts: [
      {
        approved: true,
        category: 'experience',
        text: 'Made a school runoff model',
        quote: 'Made a school runoff model'
      },
      { approved: false, text: 'PRIVATE UNAPPROVED', quote: 'PRIVATE UNAPPROVED' }
    ]
  }
}
const people = [
  {
    id: 'water',
    projectId: 'p',
    name: 'Water Faculty',
    institution: 'Fictional University',
    email: 'water@example.test',
    sourceUrl: 'https://example.test/water',
    summary: 'Water research',
    sourceExcerpt: 'Urban hydrology and stormwater runoff.',
    eligibility: 'Not confirmed',
    verified: true
  },
  {
    id: 'language',
    projectId: 'p',
    name: 'Language Faculty',
    institution: 'Fictional University',
    email: 'language@example.test',
    sourceUrl: 'https://example.test/language',
    summary: 'Language research',
    sourceExcerpt: 'Natural language processing and multilingual text.',
    eligibility: 'Not confirmed',
    verified: true
  }
]
function response(input, overrides = {}) {
  return JSON.stringify({
    scores: Object.fromEntries(
      input.candidates.map((c) => [c.id, c.person.id === 'water' ? '95,0,0,1' : '10,0,0,0'])
    ),
    ...overrides
  })
}
function parsePart(
  raw,
  input,
  ids,
  expected = { intent: 'specific', focus: 0, quote: input.student[0].text }
) {
  return api.parseMatchPart(raw, input, ids, {
    ...expected,
    topics:
      expected.topics ??
      (expected.intent === 'exploring'
        ? []
        : [{ focus: expected.focus, quote: input.student[expected.focus]?.text ?? '' }])
  })
}
test('canonical inputs ignore student aliases, candidate order and volatile record IDs; substantive changes invalidate fingerprints', () => {
  const state = fixture(),
    a = api.prepareMatch(state, people, 'p'),
    alias = { ...state, profile: { ...state.profile, name: 'Another Fictional Alias' } }
  const b = api.prepareMatch(
    alias,
    [...people]
      .reverse()
      .map((p, i) => ({ ...p, id: 'different-' + i, match: { score: 100, reason: 'STALE' } })),
    'p'
  )
  assert.equal(a.fingerprint, b.fingerprint)
  assert.ok(!JSON.stringify(a.context).includes('PRIVATE UNAPPROVED'))
  assert.ok(!JSON.stringify(a.context).includes('STALE'))
  assert.notEqual(
    a.fingerprint,
    api.prepareMatch(
      {
        ...state,
        projects: [{ ...state.projects[0], goal: 'Study multilingual language software' }]
      },
      people,
      'p'
    ).fingerprint
  )
  assert.notEqual(
    a.fingerprint,
    api.prepareMatch(
      state,
      people.map((p) => ({ ...p, sourceExcerpt: p.sourceExcerpt + ' New evidence.' })),
      'p'
    ).fingerprint
  )
})
test('displayed explanations contain only this faculty evidence, never model-authored rationales or another faculty text', () => {
  const input = api.prepareMatch(fixture(), people, 'p'),
    ids = input.candidates.map((c) => c.id),
    part = parsePart(response(input), input, ids)
  const rows = api.finishMatch(input, [part]),
    language = rows.find((r) => r.id === 'language'),
    water = rows.find((r) => r.id === 'water')
  assert.ok(language.reason.includes('Natural language processing and multilingual text.'))
  assert.ok(!language.reason.includes('Urban hydrology'))
  assert.ok(water.reason.includes('Urban hydrology and stormwater runoff.'))
  assert.ok(!water.reason.includes('Natural language processing'))
  assert.ok(water.reason.includes('eligibility and availability need separate confirmation'))
})
test('bad candidate IDs, absent evidence, invalid evidence indices and invented focus references are rejected', () => {
  const input = api.prepareMatch(fixture(), people, 'p'),
    ids = input.candidates.map((c) => c.id)
  for (const v of [
    { intent: 'specific', focus: 999, scores: {} },
    { intent: 'specific', focus: 0, scores: { invented: '95,0,0,1' } },
    {
      intent: 'specific',
      focus: 0,
      scores: Object.fromEntries(ids.map((id) => [id, '95,0,99,1']))
    },
    { intent: 'specific', focus: 0, scores: Object.fromEntries(ids.map((id) => [id, '150,0,0,1'])) }
  ])
    assert.throws(
      () =>
        parsePart(JSON.stringify({ scores: v.scores }), input, ids, {
          intent: v.intent,
          focus: v.focus
        }),
      /invalid or unsupported/
    )
  const noEvidence = api.prepareMatch(
    fixture(),
    people.map((p) => ({ ...p, sourceExcerpt: undefined, summary: 'Unverified summary' })),
    'p'
  )
  assert.throws(
    () =>
      parsePart(
        response(noEvidence),
        noEvidence,
        noEvidence.candidates.map((c) => c.id)
      ),
    /unsupported/
  )
})
test('exploratory interests cannot turn into high scores or automatic selections', () => {
  const input = api.prepareMatch(fixture(), people, 'p'),
    ids = input.candidates.map((c) => c.id)
  const scores = Object.fromEntries(ids.map((id) => [id, '0,-1,-1,0']))
  const p = parsePart(JSON.stringify({ scores }), input, ids, { intent: 'exploring', focus: -1 })
  assert.ok(
    api
      .finishMatch(input, [p])
      .every(
        (r) => r.score === 0 && !r.selected && r.reason.includes('No concrete research interest')
      )
  )
  assert.throws(
    () => parsePart(response(input), input, ids, { intent: 'exploring', focus: -1 }),
    /unsupported/
  )
})
test('incomplete or inconsistent batches never produce a partial ranking', () => {
  const input = api.prepareMatch(fixture(), people, 'p'),
    id = input.candidates[0].id
  const p = parsePart(JSON.stringify({ scores: { [id]: '90,0,0,1' } }), input, [id])
  assert.throws(() => api.finishMatch(input, [p]), /consistently rank every/)
})

test('shared focus must reference an explicit current interest or goal, never an experience fact', () => {
  const input = api.prepareMatch(fixture(), people, 'p')
  const interest = input.student.findIndex((s) => s.kind === 'interest')
  const fact = input.student.findIndex((s) => s.kind === 'fact')
  assert.deepEqual(
    api.parseFocus(
      JSON.stringify({ intent: 'specific', topics: [input.student[interest].text] }),
      input
    ),
    {
      intent: 'specific',
      focus: interest,
      quote: input.student[interest].text,
      topics: [{ focus: interest, quote: input.student[interest].text }]
    }
  )
  assert.deepEqual(api.parseFocus(JSON.stringify({ intent: 'exploring', topics: [] }), input), {
    intent: 'exploring',
    focus: -1,
    quote: '',
    topics: []
  })
  assert.throws(() => api.parseFocus('not JSON', input), /invalid research-interest/)
  for (const value of [
    { intent: 'specific', topics: [input.student[fact].text] },
    { intent: 'specific', focus: 999, quote: input.student[interest].text },
    { intent: 'exploring', focus: interest, quote: '' },
    { intent: 'specific', focus: interest, quote: 'A made-up research topic' }
  ])
    assert.throws(() => api.parseFocus(JSON.stringify(value), input), /invalid research-interest/)
})

test('merging score batches rejects different focus references as well as different intent', () => {
  const input = api.prepareMatch(fixture(), people, 'p')
  const parts = input.candidates.map((c, i) =>
    parsePart(JSON.stringify({ scores: { [c.id]: '90,0,0,1' } }), input, [c.id], {
      intent: 'specific',
      focus: i
    })
  )
  assert.throws(() => api.finishMatch(input, parts), /consistently rank every/)
})

test('named scoring input preserves every faculty evidence fragment, affiliation and restriction under its stable ID', () => {
  const input = api.prepareMatch(fixture(), people, 'p')
  const prompt = api.matchPrompt(
    input,
    input.candidates.map((c) => c.id),
    api.parseFocus(JSON.stringify({ intent: 'specific', topics: [input.student[0].text] }), input)
  )
  const wire = JSON.parse(prompt.split('Context: ')[1].split('. Requested IDs: ')[0])
  const rebuilt = wire.faculty.map((c) => ({
    id: c.id,
    institution: wire.institutions[c.institutionIndex],
    evidence: c.evidence,
    eligibility: wire.eligibility[c.eligibilityIndex]
  }))
  assert.deepEqual(
    rebuilt,
    input.context.candidates.map((c) => ({
      id: c.id,
      institution: c.institution,
      evidence: c.evidence,
      eligibility: c.eligibility
    }))
  )
  assert.ok(wire.faculty.every((c) => !Object.hasOwn(c, 'name')))
  assert.deepEqual(wire.student, input.student)
})

test('only exact evidence, affiliation and restriction duplicates share evaluation; all original profiles expand intact', () => {
  const duplicates = [
    ...people,
    { ...people[0], id: 'duplicate', name: 'Different name', email: 'different@example.test' },
    { ...people[0], id: 'other-institution', institution: 'Other University' },
    {
      ...people[0],
      id: 'other-rule',
      name: 'Restricted Faculty',
      email: 'restricted@example.test',
      eligibility: 'Graduate students only'
    }
  ]
  const input = api.prepareMatch(fixture(), duplicates, 'p'),
    snapshot = JSON.stringify(input)
  const grouped = api.groupMatchEvidence(input)
  assert.equal(grouped.input.candidates.length, 4)
  assert.equal([...grouped.members.values()].filter((ids) => ids.length === 2).length, 1)
  const focus = { intent: 'specific', focus: 0 }
  const parts = [
    {
      ...focus,
      rows: grouped.input.candidates.map((c) => ({
        id: c.id,
        score: 90,
        student: 0,
        faculty: 0,
        select: true
      }))
    }
  ]
  const expanded = api.expandMatchGroups(parts, grouped.members)
  const rows = api.finishMatch(input, expanded)
  assert.deepEqual(new Set(rows.map((r) => r.id)), new Set(duplicates.map((p) => p.id)))
  assert.equal(
    rows.find((r) => r.id === 'water').score,
    rows.find((r) => r.id === 'duplicate').score
  )
  assert.equal(JSON.stringify(input), snapshot)
  assert.throws(
    () =>
      api.expandMatchGroups(
        [
          { ...focus, rows: [{ id: 'unknown', score: 0, student: -1, faculty: -1, select: false }] }
        ],
        grouped.members
      ),
    /unknown evidence group/
  )
})

test('the provider schema excludes nonexistent evidence indices and positive scores for missing evidence', () => {
  const input = api.prepareMatch(
    fixture(),
    people.map((p) => ({
      ...p,
      sourceExcerpt: p.id === 'water' ? 'Literal research text. '.repeat(30) : undefined
    })),
    'p'
  )
  const ids = input.candidates.map((c) => c.id),
    schema = api.matchSchema(
      input,
      ids,
      api.parseFocus(JSON.stringify({ intent: 'specific', topics: [input.student[0].text] }), input)
    )
  for (const candidate of input.candidates) {
    const pattern = new RegExp(schema.properties.scores.properties[candidate.id].pattern)
    assert.equal(pattern.test('0,-1,-1,0'), true)
    assert.equal(pattern.test('90,0,' + candidate.evidence.length + ',1'), false)
    assert.equal(pattern.test('90,0,-1,1'), false)
    assert.equal(pattern.test('25,0,0,1'), false)
    if (candidate.evidence.length)
      assert.equal(pattern.test('90,0,' + (candidate.evidence.length - 1) + ',1'), true)
    else assert.equal(pattern.test('90,0,0,1'), false)
  }
})

test('approved document interests count as explicit current interests while past activities and unapproved facts do not', () => {
  const state = fixture()
  state.profile.interests = []
  state.projects[0].goal = 'Find a research opportunity'
  state.contextFacts = [
    {
      approved: true,
      category: 'interests',
      text: 'Interested in coastal flooding.',
      quote: 'Interested in coastal flooding.'
    },
    {
      approved: true,
      category: 'projects',
      text: 'Built a small robot.',
      quote: 'Built a small robot.'
    },
    {
      approved: false,
      category: 'interests',
      text: 'Unapproved chemistry topic.',
      quote: 'Unapproved chemistry topic.'
    }
  ]
  const input = api.prepareMatch(state, people, 'p')
  assert.ok(input.student.some((s) => s.kind === 'interest' && s.text.includes('coastal flooding')))
  assert.equal(
    api.parseFocus(JSON.stringify({ intent: 'specific', topics: ['coastal flooding'] }), input)
      .intent,
    'specific'
  )
  assert.throws(
    () =>
      api.parseFocus(
        JSON.stringify({ intent: 'specific', topics: ['Built a small robot.'] }),
        input
      ),
    /invalid research-interest/
  )
  assert.ok(!JSON.stringify(input.student).includes('Unapproved chemistry'))
})

test('multiple equally current topics can ground different faculty without dropping either', () => {
  const state = fixture()
  state.profile.interests = ['Urban runoff', 'Multilingual language processing']
  const input = api.prepareMatch(state, people, 'p')
  const focus = api.parseFocus(
    JSON.stringify({
      intent: 'specific',
      topics: ['Urban runoff', 'Multilingual language processing']
    }),
    input
  )
  assert.equal(focus.topics.length, 2)
  const scores = Object.fromEntries(
    input.candidates.map((c) => [c.id, c.person.id === 'water' ? '95,1,0,1' : '95,0,0,1'])
  )
  const part = api.parseMatchPart(
    JSON.stringify({ scores }),
    input,
    input.candidates.map((c) => c.id),
    focus
  )
  const rows = api.finishMatch(input, [part])
  assert.ok(rows.find((r) => r.id === 'water').reason.includes('Urban runoff'))
  assert.ok(
    rows.find((r) => r.id === 'language').reason.includes('Multilingual language processing')
  )
  assert.ok(rows.every((r) => r.score === 95))
  const invalid = { scores: Object.fromEntries(input.candidates.map((c) => [c.id, '95,2,0,1'])) }
  assert.throws(
    () =>
      api.parseMatchPart(
        JSON.stringify(invalid),
        input,
        input.candidates.map((c) => c.id),
        focus
      ),
    /unsupported/
  )
})

test('topic lists reject invented, duplicate, background-only and contradictory empty references', () => {
  const input = api.prepareMatch(fixture(), people, 'p')
  const interest = input.student.find((s) => s.kind === 'interest').text
  const fact = input.student.find((s) => s.kind === 'fact').text
  for (const value of [
    { intent: 'specific', topics: [] },
    { intent: 'exploring', topics: [interest] },
    { intent: 'specific', topics: [interest, interest.toUpperCase()] },
    { intent: 'specific', topics: ['An invented topic'] },
    { intent: 'specific', topics: [fact] },
    { intent: 'specific', topics: [''] },
    { intent: 'specific', topics: [interest], invented: true }
  ])
    assert.throws(() => api.parseFocus(JSON.stringify(value), input), /invalid research-interest/)
  const state = fixture()
  state.profile.interests = ['Urban runoff', 'Multilingual language processing']
  const multiple = api.prepareMatch(state, people, 'p')
  const a = api.parseFocus(
    JSON.stringify({ intent: 'specific', topics: state.profile.interests }),
    multiple
  )
  const b = api.parseFocus(
    JSON.stringify({ intent: 'specific', topics: [...state.profile.interests].reverse() }),
    multiple
  )
  assert.deepEqual(a, b, 'Topic order must not change numeric references')
  const schema = api.matchSchema(
    multiple,
    multiple.candidates.map((c) => c.id),
    a
  )
  for (const rule of Object.values(schema.properties.scores.properties)) {
    assert.equal(new RegExp(rule.pattern).test('90,2,0,1'), false)
    assert.equal(new RegExp(rule.pattern).test('90,1,0,1'), true)
  }
})
