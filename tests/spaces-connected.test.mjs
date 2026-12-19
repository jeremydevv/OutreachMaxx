import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { randomUUID, createHash } from 'node:crypto'
import { harness } from './fixtures/desk-service.mjs'
import { exampleDocuments } from './spaces-fixtures.mjs'

const { outputFiles } = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: [
      'export {draftKey,parseDraft,draftPrompt,mentionsAudience} from "./src/main/draft-contract"',
      'export {profileURL,publishedDetails} from "./src/main/spaces-profile"',
      'export * from "./src/main/spaces-careers"',
      'export * from "./src/main/models/budget"',
      'export * from "./src/renderer/src/spaces/replySort"',
      'export {reconcile,encodeWorkspace,restoreWorkspace,prepareReview,reviewContacts,envelope} from "./src/renderer/src/spaces/connected"',
      'export {draftFacts} from "./src/renderer/src/spaces/education"',
      'export {readFindings} from "./src/renderer/src/spaces/documentFacts"'
    ].join(';\n')
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
  define: { 'import.meta.env.MODE': '"unit"' },
  plugins: [
    {
      name: 'no-native-services',
      setup(b) {
        b.onResolve({ filter: /^\.\/(?:desk-ai|desk-service|credentials)$/ }, () => ({
          path: 'none',
          namespace: 'fixture'
        }))
        b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
          contents:
            'export function askAi(){};export function cancelAi(){};export function withSpaceStore(){};export function readCredentials(){};export function updateCredentials(){}'
        }))
      }
    }
  ]
})
const ui = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
)
const person = {
  name: 'Ari Widget',
  email: 'ari@fixture.edu',
  role: 'Professor',
  org: 'Fixture University',
  website: 'https://fixture.edu/people/ari'
}
const row = {
  ...person,
  region: 'Florida',
  area: 'Memory',
  rationale: 'Studies recall',
  source: 'Faculty directory',
  score: 95,
  evidence: {
    roleConfirmed: true,
    emailConfirmed: true,
    eligibility: 'Unknown',
    excerpt: 'Memory consolidation in young adults',
    checkedAt: new Date().toISOString()
  }
}
const entry = () => ({
  id: randomUUID(),
  spaceId: randomUUID(),
  spaceName: 'Lab inquiry',
  goal: 'Research',
  person: { ...person },
  sender: 'Gmail:student@example.test',
  subject: 'Memory research',
  body: 'May I ask about methods you use to study consolidation?'
})
const context = async () => {
  const h = await harness({ spaces: true, legacyReciprocal: false })
  await h.mod.withSpaceStore((db) => h.mod.cacheResults(db, [row]))
  return h
}

test('first-run résumé review can suggest a standalone name without inferring it from the school or filename', () => {
  const name = (text) =>
    ui.readFindings(text, 'Ari Widget resume.txt').findings.find((f) => f.field === 'name')?.value
  assert.equal(name(exampleDocuments.Résumé), 'Jordan Reed')
  assert.equal(name('Sample High School\nEducation\nSchool: Demo High School'), undefined)
  assert.equal(name('Education\nStudent name: Named Student\nSkills: Math'), 'Named Student')
  assert.equal(name('Research Interests\nSkills: Statistics'), undefined)
})
test('recipient-specific profile facts are selected before generation and honor opt-outs', () => {
  const profile = {
    name: 'Jordan',
    school: 'Valley High',
    projects: 'I built a memory task.\nI recorded river water samples.\nPRIVATE UNRELATED',
    draftFields: ['projects', 'school']
  }
  assert.deepEqual(ui.draftFacts(profile, row, 'Research'), [
    { field: 'school', value: 'Valley High' },
    { field: 'projects', value: 'I built a memory task.' }
  ])
  const river = { ...row, area: 'Sampling', evidence: { excerpt: 'Project about river water' } }
  assert.deepEqual(ui.draftFacts({ ...profile, draftFields: ['projects'] }, river, 'Research'), [
    { field: 'projects', value: 'I recorded river water samples.' }
  ])
  assert.deepEqual(ui.draftFacts({ ...profile, draftFields: [] }, river, 'Research'), [])
})
test('draft generation keeps prior correspondence and unapproved material off the prompt and rejects templates', () => {
  const request = {
    goal: 'Research',
    topics: 'Memory',
    person: {
      ...row,
      excerpt: 'Studies delayed recall at http://tracking.example/path · contact ari@fixture.edu'
    },
    fields: {
      program: 'Psychology',
      grades: 'hidden',
      gpa: 'hidden',
      rank: 'hidden',
      notes: 'hidden',
      signature: 'hidden',
      files: 'hidden'
    },
    previous: ['hidden']
  }
  const prompt = ui.draftPrompt(request)
  assert.doesNotMatch(prompt, /hidden|tracking\.example|@fixture/)
  assert.match(prompt, /Psychology/)
  const body =
    'I am interested in how you measure delayed recall. How do you select a comparison group for your memory research?'
  const old = 'Hello Professor,\n\n' + body + '\n\nStudent'
  const draft = ui.parseDraft(JSON.stringify({ subject: 'Memory', body }), [])
  assert.equal(ui.mentionsAudience(draft, request), true)
  assert.equal(
    ui.mentionsAudience(
      {
        subject: 'Hello',
        body: 'I would like to work with you. Could we chat in the future about this?'
      },
      request
    ),
    false
  )
  for (const bad of [
    body,
    body.replace('delayed', 'rapid'),
    body + ' www.example.com',
    '[Insert name here] ' + body,
    body + ' GPA 3.9'
  ])
    assert.throws(() =>
      ui.parseDraft(JSON.stringify({ subject: 'Different subject', body: bad }), [old])
    )
  assert.equal(ui.draftKey(body), ui.draftKey(body.toUpperCase().replaceAll(' ', '  ')))
})
test('faculty sections must belong to one article and identify a single person', () => {
  const header = '<div class="profile-header"><h1>Ari Widget</h1><p>Professor</p></div>'
  const body =
    '<div class="profile-body"><section><a href="mailto:ari@fixture.edu">Email</a></section></div>'
  const article = '<article>' + header + body + '</article>'
  assert.equal(ui.publishedDetails(person, article).roleConfirmed, true)
  for (const invalid of [
    article.replace(header, header + header),
    article.replace(body, body + body),
    article.replace(body, '</article><article>' + body),
    article.replace('<section>', '<section class="person">A Different Person'),
    article
      .replace('Ari Widget', 'Bea Test')
      .replace('<section>', '<section>Works with Ari Widget'),
    article.replace('Professor', 'Lecturer').replace('<section>', '<section>Professor'),
    article.replace('<section>', '<section hidden>')
  ])
    assert.throws(() => ui.publishedDetails(person, invalid))
})
test('public profile extraction isolates the person, strips tracking and ignores hidden or unrelated information', () => {
  const body =
    '<article><h2>Ari Widget</h2><p>Professor</p><a href="mailto:ari@fixture.edu">Contact</a><img src="/ari.jpg" alt="Ari Widget"><p>2017–2022 Scientist at Example Labs</p><a href="https://linkedin.com/in/ari?tracking=yes">LinkedIn</a></article>'
  const surrounding =
    '<article>Other Person <a href="mailto:other@fixture.edu">Other</a><img alt="Other Person" src="/other.jpg"></article>'
  const split = body.replace('<a href=', '</article><article>Other Person <a href=')
  assert.throws(() => ui.publishedDetails(person, '<main>' + split + '</main>'))
  const noAddress = surrounding
    .replace('mailto:other@fixture.edu', 'https://linkedin.com/in/other')
    .replace('Other</a>', 'Other</a><p>2015–2017 Researcher at Other</p>')
  const isolated = ui.publishedDetails(person, '<main>' + body + noAddress + '</main>')
  assert.equal(isolated.linkedIn, 'https://linkedin.com/in/ari')
  assert.equal(isolated.history, '2017–2022 Scientist at Example Labs')
  const result = ui.publishedDetails(person, '<main>' + body + surrounding + '</main>')
  assert.equal(result.photoUrl, 'https://fixture.edu/ari.jpg')
  assert.equal(result.linkedIn, 'https://linkedin.com/in/ari')
  assert.equal(result.history, '2017–2022 Scientist at Example Labs')
  assert.equal(result.roleConfirmed, true)
  for (const invalid of [
    body.replace('Ari Widget', 'Ari Widgets'),
    body.replace('<h2>', '<h2 hidden>'),
    body.replace('Professor', 'Professor other@fixture.edu'),
    '<script>' + body + '</script>'
  ])
    assert.throws(() => ui.publishedDetails(person, invalid))
  assert.equal(
    ui.publishedDetails(person, body.replace('/ari.jpg', 'https://tracking.example/ari.jpg'))
      .photoUrl,
    undefined
  )
  assert.equal(
    ui.publishedDetails(
      person,
      body.replace('</article>', '<a href="https://linkedin.com/in/other">Else</a></article>')
    ).linkedIn,
    undefined
  )
  for (const website of [
    'https://localhost/user',
    'https://fixture.edu@localhost/',
    'http://fixture.edu/',
    'https://127.0.0.1/',
    'https://fixture.edu:8000/',
    'https://fixture.edu/logout',
    'https://linkedin.com/in/ari'
  ])
    assert.throws(() => ui.profileURL({ ...person, website }))
})
test('linked public metadata cannot replace a visible address or another person’s dated work', () => {
  const info = {
    '@type': 'Person',
    name: person.name,
    email: person.email,
    image: { url: '/public.png' },
    sameAs: ['https://www.linkedin.com/in/ari'],
    worksFor: [
      {
        '@type': 'EmployeeRole',
        roleName: 'Scientist',
        worksFor: { name: 'Test Labs' },
        startDate: '2016',
        endDate: '2019'
      }
    ]
  }
  const ld =
    '<script type="application/ld+json">' + JSON.stringify({ '@graph': [info] }) + '</script>'
  const html = '<article>Ari Widget <strong>Professor</strong> ari@fixture.edu</article>'
  const value = ui.publishedDetails(person, html + ld)
  assert.equal(value.photoUrl, 'https://fixture.edu/public.png')
  assert.equal(value.history, '2016–2019 · Scientist at Test Labs')
  assert.equal(
    ui.publishedDetails(person, html + ld.replace('ari@fixture.edu', 'bea@fixture.edu')).history,
    undefined
  )
  assert.throws(() => ui.publishedDetails(person, ld))
})
test('local reply sorting ignores quoted offers, interviews, auto-replies and negative phrasing', () => {
  const incoming = (body, extra = {}) => ({ body, incoming: true, subject: 'Re: summer', ...extra })
  assert.equal(ui.outcome(incoming('We are pleased to offer you a summer internship.')), 'Accepted')
  assert.equal(
    ui.outcome(incoming('Sorry, we are not accepting new students this year.')),
    'Declined'
  )
  assert.equal(ui.outcome(incoming('We cannot offer you a job.')), 'Declined')
  assert.equal(ui.outcome(incoming('We would like to invite you for an interview.')), undefined)
  assert.equal(ui.interview(incoming('We would like to invite you for an interview.')), true)
  assert.equal(
    ui.outcome(incoming('Can we talk?\nOn Monday, Ari wrote:\nWe offer you a position.')),
    undefined
  )
  assert.equal(ui.outcome(incoming('We offer you a position.', { automatic: true })), undefined)
  assert.equal(
    ui.outcome(incoming('You may be offered a position if we secure funding.')),
    undefined
  )
})
test('independent Space threads, manual stages and duplicate sync remain stable', () => {
  const data = {
    profile: {},
    prefs: { sorting: true },
    spaces: ['x', 'y'].map((id) => ({ id, people: [] }))
  }
  const mail = {
    accounts: [
      { email: 'one@example.test', provider: 'gmail', id: 'a' },
      { email: 'two@example.test', provider: 'gmail', id: 'b' }
    ],
    defaultId: 'b',
    deliveries: [],
    projects: [],
    contacts: [],
    threads: [],
    messages: []
  }
  for (const [i, key] of ['x', 'y'].entries()) {
    mail.contacts.push({
      id: key,
      email: person.email,
      projectId: key,
      name: person.name,
      institution: person.org,
      sourceUrl: person.website,
      verified: true
    })
    mail.threads.push({
      id: 'thread' + key,
      candidateId: key,
      projectId: key,
      stage: 'Awaiting reply'
    })
    mail.messages.push({
      id: key,
      opportunityId: 'thread' + key,
      subject: 'Hello',
      body: 'A message',
      at: '2026-11-01T00:00:00Z',
      direction: 'outbound',
      accountId: mail.accounts[i].id
    })
  }
  mail.messages.push({
    id: 'answer',
    opportunityId: 'threadx',
    subject: 'Re: Hello',
    body: 'We are pleased to offer you an internship.',
    direction: 'inbound',
    at: '2026-11-02T00:00:00Z',
    accountId: 'a'
  })
  const state = ui.reconcile(data, mail)
  const [a, b] = state.spaces.map((s) => s.people[0])
  assert.equal(a.messages.length, 2)
  assert.equal(a.messages[1].sender, 'Gmail:one@example.test')
  assert.equal(a.pendingDecision, 'Accepted')
  assert.equal(a.unread, true)
  assert.equal(b.messages.length, 1)
  assert.equal(b.unread, false)
  a.unread = false
  a.manual = true
  a.stage = 'Pending'
  const next = ui.reconcile(state, mail).spaces[0].people[0]
  assert.equal(next.messages.length, 2)
  assert.equal(next.stage, 'Pending')
  assert.equal(next.unread, false)
})

test('file references survive relaunch, share one copy across drafts and release after final removal', async () => {
  const { mod } = await context()
  const api = { storeFile: mod.storeFile, readFile: mod.readFile }
  const resume = new File(['test cv'], 'résumé.txt', { type: 'text/plain', lastModified: 1 })
  const data = {
    profile: { resume },
    prefs: {},
    spaces: [
      {
        id: 'x',
        people: [
          { id: 'a', draft: { attachmentFile: resume } },
          { id: 'b', draft: { attachmentFile: resume } }
        ]
      }
    ]
  }
  const fresh = await ui.encodeWorkspace(data, 0, api)
  assert.equal(fresh.files.length, 1)
  assert.equal(await mod.saveWorkspace(fresh), 1)
  await assert.rejects(mod.saveWorkspace(fresh), /another window/)
  const reopened = await ui.restoreWorkspace(await mod.readWorkspace(), api)
  assert.equal(await reopened.profile.resume.text(), 'test cv')
  assert.equal(reopened.profile.resume, reopened.spaces[0].people[0].draft.attachmentFile)
  const sameFile = reopened.profile.resume
  delete reopened.profile.resume
  await mod.saveWorkspace(await ui.encodeWorkspace(reopened, 1, api))
  assert.equal((await mod.readFile(fresh.files[0])).length, 7)
  reopened.spaces[0].people = []
  await mod.saveWorkspace(await ui.encodeWorkspace(reopened, 2, api))
  await assert.rejects(mod.readFile(fresh.files[0]), /again/)
  reopened.profile.resume = sameFile
  await mod.saveWorkspace(await ui.encodeWorkspace(reopened, 3, api))
  assert.equal((await mod.readFile(fresh.files[0])).length, 7)
})
test('device budgets respect OS memory limits and CPU allocation', () => {
  const gib = 1024 ** 3
  assert.equal(ui.modelMemoryGiB(24 * gib, 0), 24)
  assert.equal(ui.modelMemoryGiB(24 * gib, 5.75 * gib), 5)
  assert.equal(ui.modelMemoryGiB(8 * gib, 32 * gib), 8)
  assert.equal(ui.modelMemoryGiB(6 * gib, 2 ** 64), 6)
  assert.deepEqual(
    [1, 2, 3, 4, 10, 128].map((n) => ui.modelThreads(n)),
    [1, 2, 3, 4, 4, 4]
  )
})
test('a slow superseded review cannot revoke the latest approval', async () => {
  const { mod, fixture } = await context()
  const original = entry()
  const latest = { ...original, body: 'Only this latest message is approved.' }
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const calls = []
  let firstToken
  const api = {
    async prepare(entries) {
      calls.push(entries[0].body)
      if (calls.length === 1) {
        started.resolve()
        await release.promise
        const tokens = await mod.prepareMail(entries)
        firstToken = tokens[0]
        return tokens
      }
      return mod.prepareMail(entries)
    }
  }
  let visible = true
  const old = ui.prepareReview(api, [original], () => visible)
  await started.promise
  visible = false
  const next = ui.prepareReview(api, [latest], () => true)
  await Promise.resolve()
  assert.deepEqual(calls, [original.body])
  release.resolve()
  assert.deepEqual(await old, [])
  const [current] = await next
  // An attachment from a closed dialog finished even later.
  assert.deepEqual(await ui.prepareReview(api, [original], () => false), [])
  assert.deepEqual(calls, [original.body, latest.body])
  await assert.rejects(mod.deliverMail(firstToken), /Review/)
  assert.equal(fixture.sends.length, 0)
  assert.equal(await mod.deliverMail(current), 'sent')
  await assert.rejects(mod.deliverMail(current), /Review/)
  assert.equal(fixture.sends.length, 1)
  const messages = (await mod.readMail()).messages
  assert.equal(messages.find((m) => m.direction === 'outbound').body, latest.body)
})
test('review follows edits in the original order and never substitutes a recipient or draft', () => {
  const ari = {
    id: 'ari',
    email: 'ari@fixture.edu',
    threadId: 'first',
    draft: { deliveryId: 'one', body: 'Initial message', attachment: 'Resume.txt' }
  }
  const bea = { id: 'bea', email: 'bea@fixture.edu', draft: { deliveryId: 'two' } }
  const opened = [ari, bea]
  const changed = { ...ari, draft: { deliveryId: 'one', body: 'Edited message' } }
  assert.equal(ui.reviewContacts(opened, [bea, ari, { id: 'unrelated' }]), opened)
  assert.equal(ui.reviewContacts(opened, [bea, { ...ari, photo: 'new', notes: 'updated' }]), opened)
  assert.notEqual(ui.reviewContacts(opened, [bea, { ...ari, verified: false }]), opened)
  assert.notEqual(ui.reviewContacts(opened, [bea, { ...ari, org: 'Another lab' }]), opened)
  const updated = ui.reviewContacts(opened, [bea, changed])
  assert.deepEqual(updated, [changed, bea])
  assert.equal(ui.reviewContacts(updated, [bea, { ...changed, photo: 'new' }]), updated)
  assert.equal(ari.draft.attachment, 'Resume.txt')
  assert.equal(ui.reviewContacts(opened, [bea]), undefined)
  for (const edit of [
    { draft: undefined },
    { draft: { ...ari.draft, deliveryId: 'replacement' } },
    { email: 'different@fixture.edu' },
    { threadId: 'different' }
  ])
    assert.equal(ui.reviewContacts(opened, [bea, { ...ari, ...edit }]), undefined)
})
test('the delivery envelope cannot include a hidden file or a different address', async () => {
  const { id, sender, subject, body, spaceId, spaceName, goal } = entry()
  const space = { id: spaceId, name: spaceName, goal }
  const draft = { deliveryId: id, sender, subject, body }
  const contact = { ...person, draft, messages: [] }
  const attachmentFile = new File(['Contents'], 'Resume.txt')
  const api = { storeFile: async () => 'file-id' }
  const create = (extra) => ui.envelope(space, { ...contact, draft: { ...draft, ...extra } }, api)
  await assert.rejects(create({ attachmentFile }), /reattach/)
  await assert.rejects(create({ attachment: 'Resume.txt' }), /reattach/)
  await assert.rejects(create({ attachment: 'Letter.txt', attachmentFile }), /reattach/)
  assert.equal((await create({})).attachment, undefined)
  assert.equal(
    (await create({ attachment: 'Resume.txt', attachmentFile })).attachment.name,
    'Resume.txt'
  )
  await assert.rejects(
    ui.envelope(
      space,
      { ...contact, email: 'other@fixture.edu', sourceIdentity: person, messages: [{}] },
      api
    ),
    /recipient/
  )
})
test('a failed review does not block a new review or grant permission to send', async () => {
  const { mod, fixture } = await context()
  const api = { prepare: mod.prepareMail }
  const item = entry()
  const failed = ui.prepareReview(api, [item, item], () => true)
  const retry = ui.prepareReview(api, [item], () => true)
  await assert.rejects(failed, /different/)
  assert.equal((await retry).length, 1)
  assert.equal(fixture.sends.length, 0)
})
test('exact-review delivery rejects fake identities, edits to sources and unverified contacts', async () => {
  const { mod, fixture } = await context()
  for (const diff of [
    { email: 'fake@fixture.edu' },
    { name: 'Bea Test' },
    { website: 'https://fixture.edu/' },
    { org: 'Other college' },
    { role: 'Director' }
  ]) {
    await assert.rejects(
      mod.prepareMail([{ ...entry(), person: { ...person, ...diff } }]),
      /Verify/
    )
  }
  await assert.rejects(
    mod.prepareMail([{ ...entry(), subject: 'Hello\nBcc: other@fixture.edu' }]),
    /line/
  )
  await assert.rejects(
    mod.prepareMail([{ ...entry(), sender: 'Gmail:former@example.test' }]),
    /sending account/
  )
  const item = entry()
  await assert.rejects(
    Promise.resolve().then(() => mod.prepareMail([item, item])),
    /different/
  )
  const [initial] = await mod.prepareMail([item])
  const [edited] = await mod.prepareMail([{ ...item, body: 'Final approved version.' }])
  await assert.rejects(mod.deliverMail(initial), /Review/)
  assert.equal(fixture.sends.length, 0)
  const results = await Promise.allSettled([mod.deliverMail(edited), mod.deliverMail(edited)])
  assert.equal(results.filter((x) => x.value === 'sent').length, 1)
  assert.equal(fixture.sends.length, 1)
  const records = await mod.readMail()
  assert.equal(
    records.messages.find((m) => m.direction === 'outbound').body,
    'Final approved version.'
  )
  assert.equal(records.threads.length, 1)
  await assert.rejects(mod.prepareMail([item]), /sent or pending/)
  await assert.rejects(mod.prepareMail([{ ...item, id: randomUUID() }]), /already has outreach/)
})
test('unconfirmed transport stays on hold and never submits twice', async () => {
  const { mod, fixture } = await context()
  fixture.mode = 'unknown'
  const item = entry()
  const [token] = await mod.prepareMail([item])
  assert.equal(await mod.deliverMail(token), 'unknown')
  await assert.rejects(mod.deliverMail(token), /Review/)
  await assert.rejects(mod.prepareMail([item]), /pending/)
  const mail = await mod.readMail()
  assert.equal(mail.deliveries[0].status, 'unknown')
  assert.equal(mail.threads.length, 0)
  assert.equal(fixture.sends.length, 1)
})
test('known refusal can be reviewed again, but account changes invalidate review', async () => {
  const { mod, fixture } = await context()
  fixture.mode = 'fail'
  const item = entry()
  const [one] = await mod.prepareMail([item])
  assert.equal(await mod.deliverMail(one), 'failed')
  const [again] = await mod.prepareMail([item])
  await mod.performAction({ type: 'disconnect', id: (await mod.readMail()).defaultId })
  await assert.rejects(mod.deliverMail(again), /Connect/)
  fixture.email = 'student@example.test'
  await mod.performAction({ type: 'connectOauth', provider: 'gmail' })
  fixture.mode = 'ok'
  const [retry] = await mod.prepareMail([item])
  assert.equal(await mod.deliverMail(retry), 'sent')
  assert.equal(fixture.sends.length, 2)
})
test('a missing, renamed or tampered attachment cannot leave the device', async () => {
  const { mod, fixture } = await context()
  const id = await mod.storeFile(new TextEncoder().encode('Local file'))
  const attachment = { id, name: 'Letter.txt', type: 'text/plain', modified: 1, size: 10 }
  const item = { ...entry(), attachment }
  await assert.rejects(
    mod.prepareMail([{ ...item, attachment: { ...attachment, name: '../secret.txt' } }]),
    /attachment/
  )
  const [token] = await mod.prepareMail([item])
  await mod.withSpaceStore((db) =>
    db.put('space-files', id, Buffer.from('Other file').toString('base64'))
  )
  await assert.rejects(mod.deliverMail(token), /changed/)
  assert.equal(fixture.sends.length, 0)
})
const baseQuery = {
  goal: 'Internship',
  institution: '',
  keywords: '',
  roles: 'Recruiters',
  topics: 'Software',
  locations: 'United States',
  sources: 'Lever',
  all: false
}
const posting = (i = 1) => ({
  text: 'Software intern ' + i,
  categories: { location: 'Miami, Florida', commitment: 'Internship' },
  hostedUrl: 'https://jobs.lever.co/zoox/' + i,
  country: 'US',
  descriptionPlain: 'Recruiter: Ari Widget at ari.widget@zoox.com'
})
const digest = (value) => createHash('sha256').update(value.toLowerCase()).digest('hex')
test('job discovery uses the selected boards, applies filters, deduplicates people and paginates listings', async () => {
  const urls = [],
    found = []
  const fake = async (url) => {
    urls.push(url)
    return Response.json(
      url.includes('/zoox?')
        ? [
            ...Array.from({ length: 15 }, (_, i) => posting(i)),
            { ...posting(18), text: 'Director', categories: { location: 'United States' } },
            { ...posting(19), text: 'Financial internship' },
            { ...posting(20), country: 'GB', categories: { location: 'London' } },
            { ...posting(21), hostedUrl: 'file:///unsafe' }
          ]
        : []
    )
  }
  const search = (options, criteria = baseQuery) =>
    ui.searchCareers(
      criteria,
      { limit: 20, ...options },
      new AbortController().signal,
      (e) => found.push(...(e.rows || [])),
      fake
    )
  const first = await search({})
  assert.equal(first.openings.length, 12)
  assert.ok(urls.every((u) => u.startsWith('https://api.lever.co/')))
  assert.equal(first.more, true)
  assert.equal(found.length, 1)
  assert.equal(found[0].email, 'ari.widget@zoox.com')
  const seenOpenings = first.openings.map((j) => digest(j.url))
  const second = await search({ seenOpenings, seen: [digest(found[0].email)], deeper: true })
  assert.equal(second.found, 0)
  assert.equal(second.openings.length, 3)
  assert.equal(second.exhausted, true)
  const refreshed = await search({ seenOpenings, refresh: true })
  assert.equal(refreshed.openings.length, 12)
  const none = await search({}, { ...baseQuery, keywords: 'Quantum' })
  assert.equal(none.openings.length, 0)
  const browse = await search({}, { ...baseQuery, roles: 'Engineers' })
  assert.equal(browse.found, 0)
  assert.equal(browse.openings.length, 12)
})
test('small career batches keep the next eligible opening for the next search', async () => {
  const rows = [
    { ...posting(1), text: 'Software engineer intern' },
    {
      ...posting(2),
      text: 'Software engineering intern',
      descriptionPlain: 'Contact: Bea Test at bea.test@zoox.com'
    }
  ]
  const fake = async (url) => Response.json(url.includes('/zoox?') ? rows : [])
  const seen = [],
    seenOpenings = []
  for (const more of [true, false]) {
    const batch = []
    const report = await ui.searchCareers(
      { ...baseQuery, topics: 'Software engineering' },
      { limit: 1, seenOpenings, seen },
      new AbortController().signal,
      (e) => batch.push(...(e.rows || [])),
      fake
    )
    assert.equal(report.more, more)
    assert.equal(batch.length, 1)
    assert.equal(report.openings.length, 1)
    assert.equal(report.openings[0].url, batch[0].website)
    seenOpenings.push(digest(batch[0].website))
    seen.push(digest(batch[0].email))
  }
  assert.equal(new Set(seen).size, 2)
})
test('career pages never invent email or promote a privacy or accommodation inbox', () => {
  const [job] = ui.parseBoard(JSON.stringify([posting()]), 'Zoox', 'lever', 'zoox')
  for (const text of [
    'Recruiter: Ari Widget at privacy@zoox.com',
    'Recruiter: Ari Widget at ari@other.com',
    'For accommodation, contact Ari Widget at ari@zoox.com',
    'Jobs inbox: hiring@zoox.com',
    'Contact: Ari Widget',
    'Contact: Ari Widget at ari@example.org'
  ]) {
    assert.equal(ui.postingContact({ ...job, description: text }, ''), undefined)
  }
  const ny = { ...job, source: 'New York' }
  const fields = (name, mail) =>
    '<div class="row"><div class="leftCol">Name</div><div class="rightCol">' +
    name +
    '</div></div><div class="row"><div class="leftCol">Email Address</div><div class="rightCol">' +
    mail +
    '</div></div>'
  assert.equal(
    ui.postingContact(ny, fields('Recruitment Office', 'careers@agency.ny.gov')).role,
    'Hiring office'
  )
  assert.equal(
    ui.postingContact(ny, fields('Recruitment Office', 'benefits@agency.ny.gov')),
    undefined
  )
})
