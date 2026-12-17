import { test } from 'node:test'
import { exampleDocuments } from './spaces-fixtures.mjs'
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const { outputFiles } = await build({
  stdin: {
    contents:
      "export * from './model'; export * from '../../../../tests/fixtures/workspace'; export * from './contactData'; export * from './experience'; export * from './documentFacts'; export * from './education'; export * from './tokens'",
    resolveDir: 'src/renderer/src/spaces',
    loader: 'ts'
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm'
})
const {
  experienceHints,
  experiences,
  tidyExperience,
  withExperience,
  applyFindings,
  destinationFor,
  readFindings,
  recordsForReview,
  reviewFindings,
  decideDetail,
  editDetails,
  learnContact,
  signatureDetails,
  validDetail,
  makePrimary,
  personalCopy,
  suggestedSender,
  address,
  accountId,
  mergeTerms,
  schoolOf,
  terms,
  uniqueTerms,
  tagSuggestions,
  archiveInactive,
  classify,
  canApproveContact,
  deliverPreview,
  draftReady,
  lastIncoming,
  lastOutgoing,
  lookup,
  makeCriteria,
  needsReply,
  newDraft,
  newSpace,
  noFilters,
  restoreStage,
  revealDecision,
  sampleReply,
  sampleWorkspace,
  stageChange
} = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64')
)

test('Saved searches exclude earlier results and combine optional filters', () => {
  const { spaces } = sampleWorkspace()
  const research = spaces[0]
  const { matches, seen } = lookup(research, spaces, noFilters, 'Assisted')
  assert.equal(seen, research.people.length)
  assert.equal(new Set(matches.map((p) => p.email)).size, matches.length)
  const first = matches[0]
  const filters = {
    keywords: first.area,
    region: first.region,
    organization: first.org,
    minScore: first.score
  }
  const previous = JSON.stringify(research)
  const filtered = lookup(research, spaces, filters, 'Manual').matches
  assert.ok(filtered.length > 0 && filtered.length < matches.length)
  assert.ok(
    filtered.every(
      (p) =>
        p.org === first.org &&
        p.region === first.region &&
        p.score >= first.score &&
        p.decision === 'Needs review'
    )
  )
  assert.equal(JSON.stringify(research), previous)
  const updated = { ...research, people: [...research.people, ...filtered] }
  assert.equal(lookup(updated, spaces, filters, 'Automatic').matches.length, 0)
  assert.equal(
    lookup(updated, spaces, noFilters, 'Assisted').matches.length,
    matches.length - filtered.length
  )
})

test('directory identity changes block approval and draft review until the original fields are restored', () => {
  const { spaces, prefs } = sampleWorkspace()
  const record = {
    ...spaces[0].people[0],
    messages: [],
    fieldOrigins: {},
    decision: 'Ready',
    draft: { subject: 'Fixture', body: 'Fixture', sender: prefs.accounts[0] },
    website: 'https://example.edu/people',
    evidence: { emailConfirmed: true, roleConfirmed: true }
  }
  assert.equal(canApproveContact(record), true)
  assert.equal(draftReady(record, prefs), true)
  for (const key of ['name', 'role', 'org', 'website']) {
    const value = key === 'website' ? 'https://example.edu/other' : 'Other person'
    const edited = { ...record, ...editDetails(record, { [key]: value }) }
    assert.equal(edited.decision, 'Needs review')
    assert.equal(canApproveContact(edited), false)
    assert.equal(draftReady(edited, prefs), false)
    assert.equal(deliverPreview(edited, 1), edited)
    const restored = { ...edited, ...editDetails(edited, { [key]: record[key] }) }
    assert.equal(canApproveContact(restored), true)
    assert.equal(restored.decision, 'Needs review')
  }
  const alias = { ...record, evidence: { emailConfirmed: false, roleConfirmed: true } }
  assert.equal(canApproveContact(alias), false)
  assert.equal(draftReady(alias, prefs), false)
  assert.equal(canApproveContact({ ...record, ...editDetails(record, { area: 'Physics' }) }), true)
})

test('Contact approval stays independent of drafting and sending', () => {
  assert.equal(classify('Manual', 99), 'Needs review')
  assert.equal(classify('Assisted', 84), 'Needs review')
  assert.equal(classify('Assisted', 85), 'Ready')
  assert.equal(classify('Automatic', 73), 'Ready')
  assert.equal(classify('Automatic', 99, 'Another Space'), 'Needs review')
  const { spaces } = sampleWorkspace()
  const candidates = lookup(spaces[0], spaces, noFilters, 'Automatic').matches
  assert.ok(candidates.some((p) => p.previous && p.decision === 'Needs review'))
  assert.ok(candidates.every((p) => !p.draft && !p.messages.length))
})

test('Goal-specific drafts use the selected profile, editable sender and explicit review state', () => {
  const { profile, prefs } = sampleWorkspace()
  for (const [goal, topic, expected] of [
    ['Research', 'Learning', 'Research'],
    ['Internship', 'Engineering', 'Internship'],
    ['Job', 'Operations', 'roles']
  ]) {
    const s = newSpace(goal, { ...makeCriteria(goal, 'Undergraduate'), name: goal, topics: topic })
    const [p] = lookup(s, [s], noFilters, 'Assisted').matches
    const blank = newDraft(p, s, profile, 'Gmail', false)
    assert.equal(draftReady({ ...p, draft: blank }, prefs), false)
    const draft = newDraft(p, s, profile, 'Outlook')
    assert.match(draft.subject, new RegExp(expected))
    assert.ok(draft.body.includes(profile.name))
    assert.equal(draftReady({ ...p, draft }, { ...prefs, accounts: ['Gmail'] }), false)
    assert.equal(draftReady({ ...p, draft }, prefs), true)
    const delivered = deliverPreview({ ...p, draft }, 100)
    assert.equal(delivered.draft, undefined)
    assert.equal(lastOutgoing(delivered).sender, 'Outlook')
    assert.equal(lastIncoming(delivered), undefined)
    assert.equal(deliverPreview(delivered, 101), delivered)
  }
})

test('The exact outgoing thread determines where a sample reply belongs', () => {
  const workspace = sampleWorkspace()
  const [research, internships] = workspace.spaces
  const p = research.people[0]
  const sameEmail = {
    ...p,
    messages: [{ ...lastOutgoing(p), sender: 'Outlook' }],
    stage: 'Email sent',
    unread: false
  }
  internships.people.push(sameEmail)
  const reply = sampleReply(sameEmail, 'Interview', 'Internship', workspace, Date.now())
  assert.equal(lastIncoming(reply).sender, 'Outlook')
  assert.equal(lastIncoming(p).sender, 'Gmail')
  assert.equal(p.messages.length, 2)
  assert.equal(reply.stage, 'Pending')
  assert.equal(needsReply(reply), true)
  assert.ok(reply.tags.includes('Interview'))
  const draft = newDraft(reply, internships, workspace.profile, 'Gmail')
  assert.equal(draft.sender, 'Outlook')
  assert.equal(draft.body, '')
  assert.equal(draft.subject, lastIncoming(reply).subject)
  const unrelated = { ...p, messages: [] }
  assert.equal(sampleReply(unrelated, 'Offer', 'Research', workspace, 1), unrelated)
})

test('Only an offer is accepted automatically. A manual correction or disabled sorting wins', () => {
  const workspace = sampleWorkspace()
  const p = workspace.spaces[0].people[0]
  for (const [kind, stage] of Object.entries({
    Question: 'Pending',
    Interview: 'Pending',
    Offer: 'Accepted',
    Decline: 'Declined'
  })) {
    const reply = sampleReply(p, kind, 'Research', workspace, Date.now())
    assert.equal(revealDecision(reply).stage, stage)
    if (['Offer', 'Decline'].includes(kind)) assert.equal(reply.stage, 'Pending')
    assert.equal(reply.unread, true)
  }
  const manual = stageChange(p, 'Declined')
  assert.equal(sampleReply(manual, 'Offer', 'Research', workspace, 1).stage, 'Declined')
  workspace.prefs.sorting = false
  assert.equal(sampleReply(p, 'Offer', 'Research', workspace, 1).stage, p.stage)
})

test('Unanswered threads archive on schedule. A restore, draft or follow-up keeps a thread open', () => {
  const workspace = sampleWorkspace()
  const [s] = workspace.spaces
  const sent = s.people.find((p) => p.stage === 'Email sent' && !p.followUp)
  const at = lastOutgoing(sent).at
  const day = 86400000
  s.people = [
    sent,
    { ...sent, draft: { ...lastOutgoing(sent) } },
    { ...sent, followUp: '2027-05-01' }
  ]
  assert.equal(archiveInactive(workspace, at + 9 * day).spaces[0].people[0].stage, 'Email sent')
  const [archived, drafting, reminder] = archiveInactive(workspace, at + 10 * day).spaces[0].people
  assert.equal(archived.stage, 'Archived')
  assert.equal(drafting.stage, 'Email sent')
  assert.equal(reminder.stage, 'Email sent')
  assert.equal(
    sampleReply(archived, 'Question', 'Research', workspace, at + 11 * day).stage,
    'Pending'
  )
  const restored = stageChange(archived, restoreStage(archived))
  s.people = [restored]
  assert.equal(archiveInactive(workspace, at + 15 * day).spaces[0].people[0].stage, 'Email sent')
})

test('Contact details update from the latest signature, with manual fields protected', () => {
  const p = sampleWorkspace().spaces[0].people[0]
  const original = { ...p }
  const at = Date.now()
  const parsed = learnContact(
    p,
    'Hello\nBest,\nMaya Chen\nPhone: (617) 555-0162 | Lab: Sleep Lab\nEmail: other@example.org\nRole: Director',
    at
  )
  assert.equal(parsed.email, p.email)
  assert.equal(parsed.otherEmail, 'other@example.org')
  assert.equal(parsed.department, 'Sleep Lab')
  assert.equal(parsed.phone, '(617) 555-0162')
  assert.equal(parsed.fieldOrigins.phone, 'Signature')
  assert.equal(parsed.role, p.role)
  assert.deepEqual(
    parsed.suggestions.map((s) => s.field),
    ['role']
  )
  const approved = { ...parsed, ...decideDetail(parsed, parsed.suggestions[0], true) }
  assert.equal(approved.role, 'Director')
  assert.equal(approved.fieldOrigins.role, 'Confirmed')
  const own = {
    ...approved,
    ...editDetails(approved, { phone: '202-555-0186', department: '', website: 'example.org' })
  }
  const newer = learnContact(
    own,
    'Best,\nMaya\nRole: Faculty\nPhone: (617) 555-0113\nLab: Memory Lab',
    at + 5
  )
  assert.equal(newer.role, 'Director')
  assert.equal(newer.phone, '202-555-0186')
  assert.equal(newer.department, '')
  assert.equal(newer.suggestions.length, 3)
  const decision = {
    ...newer,
    ...decideDetail(
      newer,
      newer.suggestions.find((s) => s.field === 'phone'),
      false
    )
  }
  assert.equal(
    learnContact(decision, 'Regards,\nMaya\nPhone: (617) 555-0113', at + 6).suggestions.some(
      (s) => s.field === 'phone'
    ),
    false
  )
  assert.equal(learnContact(decision, 'Best,\nMaya\nRole: Old title', at + 3), decision)
  assert.equal(newer.email, p.email)
  assert.deepEqual(p, original)
})

test('Quoted mail, links in prose and malformed detail values never populate a record', () => {
  assert.deepEqual(
    signatureDetails(
      "Here is someone else's link https://example.org\nOn Monday, Ada wrote:\nBest,\nAda\nPhone: 202-555-0112"
    ),
    {}
  )
  assert.deepEqual(signatureDetails('I can help with your project.\nOffice: 202-555-0101'), {})
  assert.deepEqual(
    signatureDetails('Best,\nAda\nEmail: broken\nWeb: javascript:alert(1)\n> Phone: 202-555-0123'),
    {}
  )
  assert.equal(validDetail('phone', 'not a telephone number'), false)
  assert.equal(validDetail('website', 'https://example.org/about'), true)
  assert.equal(validDetail('name', ''), false)
  assert.deepEqual(signatureDetails('Hi there\nTel: 202-555-0112\nWeb: example.org'), {
    phone: '202-555-0112',
    website: 'example.org'
  })
})

test('Confirmed projects keep their metadata when importing another document, without assuming skills from grades', () => {
  const p = {
    ...sampleWorkspace().profile,
    name: 'Jordan Reed',
    school: 'Westbrook High School',
    projects: 'I measured sleep duration.',
    skills: ''
  }
  const original = experiences(p)
  const profile = withExperience(p, [
    {
      ...original[0],
      title: 'Sleep study',
      start: '2025',
      organization: 'School science club',
      skills: 'Private skill'
    }
  ])
  const file = readFindings(
    exampleDocuments.Transcript +
      '\nTechnical skills: R, Python\nCapstone project: I built a sensor.\nCumulative GPA: 3.80'
  )
  const reviewed = applyFindings(profile, file, 'primary', ['skills', 'projects'])
  assert.deepEqual(terms(reviewed.skills), ['R', 'Python'])
  assert.equal(experiences(reviewed).length, 2)
  assert.equal(experiences(reviewed)[0].organization, 'School science club')
  assert.equal(experiences(reviewed)[1].description, 'I built a sensor.')
  assert.doesNotMatch(reviewed.projects, /2025|club|private|GPA|3\.80/i)
  assert.deepEqual(
    tidyExperience(applyFindings(reviewed, file, 'primary', ['projects'])).experience,
    reviewed.experience
  )
  const repeat = readFindings('Jordan Reed\nProjects: I measured sleep duration.')
  assert.equal(experiences(applyFindings(reviewed, repeat, 'primary', ['projects'])).length, 2)
  assert.ok(!reviewed.skills.includes('Statistics'))
})

test('Résumé and transcript imports are suggestions, de-duplicate lists and leave performance fields off by default', () => {
  const { profile } = sampleWorkspace()
  const doc = readFindings(
    exampleDocuments.Transcript + '\nStudent ID: 00000009\nDate of Birth: 10-15-1999'
  )
  const rows = reviewFindings(profile, doc.findings, 'primary')
  assert.equal(doc.kind, 'Transcript')
  assert.equal(rows.filter((f) => f.locked).length, 5)
  assert(rows.filter((f) => f.locked).every((f) => !f.checked))
  assert(!JSON.stringify(doc).includes('00000009'))
  assert(!JSON.stringify(doc).includes('10-15'))
  assert(!doc.findings.some((f) => f.field === 'skills'))
  const selected = rows.filter((f) => f.checked).map((f) => f.field)
  const next = applyFindings(profile, doc, 'primary', selected)
  assert.equal(next.grade, undefined)
  assert.equal(terms(next.courses).filter((v) => v === 'AP Biology').length, 1)
  assert(terms(next.courses).includes('Brain and Behavior'))
  assert(!profile.courses.includes('Brain and Behavior'))
  const revised = applyFindings(
    next,
    doc,
    'primary',
    doc.findings.map((f) => f.field)
  )
  assert.equal(revised.grade, '3.84')
  assert.equal(revised.gradeType, 'Unweighted')
  assert.equal(revised.classSize, '412')
  assert(!JSON.stringify(revised).includes('Class rank:'))
  assert(reviewFindings(revised, doc.findings, 'primary').every((f) => f.unchanged))
})

test('Separate high school and college records from one file without mixing institutional details', () => {
  const { profile } = sampleWorkspace()
  const input =
    'EDUCATION\nWestbrook High School | 2024–2028\nGPA: 3.94 / 4.00\nCoursework: Chemistry\nAlder University | 2026–2029\nGPA: 3.23 / 4.00\nCoursework: Calculus III\nSkills: Rust, Python'
  const [high, college] = recordsForReview(readFindings(input))
  const fields = (doc) => doc.findings.map((f) => f.field)
  assert.equal(high.findings.find((f) => f.field === 'grade').value, '3.94')
  assert.equal(college.findings.find((f) => f.field === 'grade').value, '3.23')
  const first = applyFindings(profile, high, 'primary', fields(high))
  assert.equal(destinationFor(first, college.findings), 'new')
  const added = applyFindings(first, college, 'new', fields(college))
  assert.equal(added.otherSchools[1].courses, 'Calculus III')
  assert.equal(added.otherSchools[1].grade, '3.23')
  assert.equal(added.grade, '3.94')
  assert(!added.courses.includes('Calculus III'))
  assert.equal(destinationFor(added, college.findings), '1')
  assert.equal(applyFindings(added, college, 'new', fields(college)), added)
  const wrong = reviewFindings(first, college.findings, 'primary')
  assert(wrong.find((r) => r.field === 'school').blocked)
  assert(wrong.every((r) => !r.checked))
  const switched = makePrimary(added, 1)
  assert.equal(switched.school, 'Alder University')
  assert.equal(switched.grade, '3.23')
  assert.deepEqual(switched.otherSchools[1], schoolOf(added))
  assert.equal(switched.skills, added.skills)
  assert.equal(schoolOf(switched).skills, undefined)
})

test('An approval of a different scale alone cannot change the meaning of a saved GPA', () => {
  const { profile } = sampleWorkspace()
  const prior = { ...profile, grade: '3.21', scale: '4.0', gradeType: 'Unweighted' }
  const doc = readFindings('Transcript\nGPA: 4.21 / 5.0')
  const updated = applyFindings(prior, doc, 'primary', ['scale'])
  assert.equal(updated.scale, '4.0')
  assert.equal(updated.grade, '3.21')
  const full = applyFindings(prior, doc, 'primary', ['grade', 'scale'])
  assert.equal(full.scale, '5.0')
  assert.equal(full.grade, '4.21')
  assert.equal(full.gradeType, undefined)
})

test('The intro preview and generated draft use chosen fields only, never grades or rank', () => {
  const { profile, spaces } = sampleWorkspace()
  const privateProfile = {
    ...profile,
    grade: '3.9821',
    gradeType: 'Weighted',
    rank: '27',
    classSize: '418',
    awards: 'Science prize',
    draftFields: ['awards', 'skills']
  }
  const s = spaces[0]
  const contact = s.people.find((p) => !p.messages.length)
  const { intro, background } = personalCopy(privateProfile, { person: contact, goal: s.goal })
  const draft = newDraft(contact, s, privateProfile, 'Outlook')
  assert(draft.body.includes(intro))
  assert(draft.body.includes(background))
  for (const term of ['Python', 'Science prize']) assert(draft.body.includes(term))
  for (const term of [
    '3.9821',
    'Weighted',
    '27',
    '418',
    privateProfile.school,
    privateProfile.projects
  ])
    assert(!draft.body.includes(term))
  const updated = newDraft(contact, s, { ...privateProfile, draftFields: [] }, 'Gmail')
  assert(!updated.body.includes('Science prize'))
  assert(draft.body.includes('Science prize'))
})

test('The contact sender applies only to new drafts and replies keep the thread account', () => {
  const { spaces, profile } = sampleWorkspace()
  const s = spaces[0]
  const c = { ...s.people.find((p) => !p.messages.length), sender: 'Outlook' }
  assert.equal(newDraft(c, s, profile, 'Gmail').sender, 'Outlook')
  assert.deepEqual(newDraft(c, s, profile, 'Gmail', false), {
    sender: 'Outlook',
    subject: '',
    body: ''
  })
  const p = s.people[0]
  assert.equal(newDraft(p, s, profile, 'Outlook').sender, 'Gmail')
  const { matches } = lookup(s, spaces, { ...noFilters, keywords: 'Sleep, Memory' }, 'Manual')
  assert(matches.length > 0)
  assert(matches.every((contact) => /memory|sleep/i.test(contact.area)))
})

test('Token handling preserves the first spelling, normalizes whitespace and covers pasted lists', () => {
  assert.deepEqual(terms('Sleep, sleep ;\nMemory\tAttention, SLEEP'), [
    'Sleep',
    'Memory',
    'Attention'
  ])
  assert.deepEqual(uniqueTerms(['New  York', ' New york ', '', 'NY']), ['New York', 'NY'])
  assert.equal(mergeTerms('AP Psychology', 'ap psychology, French'), 'AP Psychology, French')
  assert.equal(
    tagSuggestions([{ tags: ['research', 'INTERVIEW'] }]).filter(
      (t) => t.toLowerCase() === 'interview'
    ).length,
    1
  )
})

test('The draft chooses relevant experience by contact, leaves unrelated projects out and varies the request', () => {
  const { profile, spaces } = sampleWorkspace()
  const people = spaces[0].people.map((p) => ({ ...p, messages: [] }))
  const writer = {
    ...profile,
    projects: 'I compared sleep and recall.\nI built a React app.\nI designed a Figma prototype.'
  }
  const mail = (area, s = spaces[2]) =>
    newDraft({ ...s.people[0], area, department: undefined, messages: [] }, s, writer, 'Gmail').body
  assert.match(mail('Frontend engineering'), /React app/)
  assert.doesNotMatch(mail('Frontend engineering'), /sleep|Figma/)
  assert.match(mail('Memory', spaces[0]), /sleep and recall/)
  assert.doesNotMatch(mail('Paleontology', spaces[0]), /React|sleep|Figma/)
  const drafts = people.map((p) => newDraft(p, spaces[0], profile, 'Gmail').body)
  assert.equal(new Set(drafts).size, drafts.length)
  assert(new Set(drafts.map((d) => d.split('?')[0].split('. ').at(-1))).size > 1)
})
test('Only matching institutional domains get sender suggestions and a reply cannot switch accounts', () => {
  const { prefs, profile, spaces } = sampleWorkspace()
  const p = spaces[0].people[0]
  const other = accountId('Gmail', ' Jordan@Campus.Example.EDU ')
  assert.equal(address(other), 'jordan@campus.example.edu')
  const accounts = ['Gmail', other, 'Outlook']
  const c = { ...p, messages: [], email: 'researcher@lab.campus.example.edu' }
  assert.equal(suggestedSender(c, accounts), other)
  assert.equal(newDraft(c, spaces[0], profile, prefs.sender).sender, prefs.sender)
  assert.equal(newDraft({ ...c, sender: other }, spaces[0], profile, prefs.sender).sender, other)
  assert.equal(suggestedSender({ ...c, email: 'prof@notcampus.example.edu' }, accounts), undefined)
  assert.equal(
    suggestedSender({ ...c, email: 'reader@example.org' }, ['Gmail:writer@example.org']),
    undefined
  )
  assert.equal(suggestedSender(p, accounts), undefined)
  assert.equal(
    draftReady({ ...p, draft: { subject: 'Hi', body: 'Reply', sender: 'Outlook' } }, prefs),
    false
  )
})

test('Coursework suggests skills across schools without repeating saved ones', () => {
  const hints = experienceHints({
    courses: 'Statistics',
    otherSchools: [{ courses: 'Research methods' }],
    skills: 'statistics'
  })
  assert.equal(hints.course, 'Research methods')
  assert.ok(hints.options.includes('Research design'))
  assert.ok(hints.options.includes('Data analysis'))
  assert.ok(!hints.options.includes('Statistics'))
})
