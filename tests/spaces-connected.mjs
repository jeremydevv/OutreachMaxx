import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { _electron } from 'playwright'
import { mkdtemp, mkdir, writeFile, readFile, symlink, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { controls } from './spaces-harness.mjs'
import { exampleDocuments } from './spaces-fixtures.mjs'

const require = createRequire(import.meta.url)
const root = resolve('.')
const dir = await mkdtemp(join(tmpdir(), 'omx-connected-'))
const out = resolve('artifacts/spaces-live/connected')
const fixture = join(dir, 'fixture.json')
await mkdir(out, { recursive: true })
await mkdir(join(dir, 'main'))
await mkdir(join(dir, 'data'))
await writeFile(fixture, '{}', { mode: 0o600 })
const read = async () => JSON.parse(await readFile(fixture, 'utf8'))
const change = async (next) => writeFile(fixture, JSON.stringify({ ...(await read()), ...next }))
await symlink(join(root, 'out/preload'), join(dir, 'preload'))
await symlink(join(root, 'out/renderer'), join(dir, 'renderer'))
await build({
  stdin: {
    resolveDir: root,
    loader: 'ts',
    contents: [
      'import "./tests/fixtures/spaces-providers.mjs";',
      'import "./src/main/index.ts";',
      'import {updateCredentials} from "./src/main/credentials.ts";',
      'globalThis.activateSyntheticMember=()=>updateCredentials(r=>{r.account={token:"A".repeat(43),expires:Math.floor(Date.now()/1000)+3600,origin:"https://dev.outreachmaxx.org"}})'
    ].join('\n')
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: join(dir, 'main/index.cjs'),
  external: ['electron'],
  plugins: [
    {
      name: 'isolated-services',
      setup(b) {
        b.onResolve({ filter: /icon\.png\?asset$/ }, () => ({
          path: 'asset',
          namespace: 'synthetic'
        }))
        b.onResolve(
          { filter: /^\.\/(secure-storage|mail-adapters|desk-ai|email-service|directory-device)$/ },
          ({ path }) => ({
            path: join(
              root,
              'tests/fixtures/',
              ({ './email-service': 'spaces-oauth', './mail-adapters': 'desk-mail' }[path] ||
                path.slice(2)) + '.ts'
            )
          })
        )
        b.onResolve({ filter: /^\.\/spaces-store$/ }, ({ importer }) =>
          importer.endsWith('spaces-ipc.ts')
            ? { path: join(root, 'tests/fixtures/review-store.mjs') }
            : undefined
        )
        b.onResolve({ filter: /^\.\/reach$/ }, () => ({ path: 'reach', namespace: 'synthetic' }))
        b.onResolve({ filter: /^node:https$/ }, (args) =>
          args.importer.endsWith('spaces-profile.ts')
            ? { path: 'public', namespace: 'synthetic' }
            : undefined
        )
        b.onLoad({ filter: /.*/, namespace: 'synthetic' }, ({ path }) => {
          if (path === 'asset')
            return {
              contents: 'export default ' + JSON.stringify(join(root, 'resources/icon.png'))
            }
          if (path === 'public')
            return {
              contents: [
                'import {EventEmitter} from "node:events"; import {Readable} from "node:stream";',
                'export function request(url,settings,done){const req=new EventEmitter(); req.end=()=>{',
                'const photo=url.pathname.endsWith(".png"); const html="<html><body><article><h1>Ari Widget</h1> <p>Professor, Fixture University</p> <a href=mailto:ari@fixture.edu>ari@fixture.edu</a><a href=https://linkedin.com/in/ari-widget>Profile</a><p>2018–2022 Researcher at Test Labs</p><img alt=\\"Ari Widget\\" src=/ari.png></article></body></html>";',
                'const r=Readable.from([photo?require("node:fs").readFileSync(' +
                  JSON.stringify(join(root, 'resources/icon.png')) +
                  '):Buffer.from(html)]); r.headers={"content-type":photo?"image/png":"text/html"};r.statusCode=200;done(r)}; return req}'
              ].join('\n')
            }
          return {
            resolveDir: root,
            contents: [
              'import {runner,verifyFacultyProfile,helperDirectory} from "./tests/fixtures/reach.ts";',
              'export {verifyFacultyProfile,helperDirectory};',
              'const initial=runner({facultyPages:' +
                JSON.stringify([
                  {
                    name: 'Ari Widget',
                    institution: 'Fixture University',
                    url: 'https://fixture.edu/people/ari',
                    emails: ['ari@fixture.edu'],
                    researchExcerpt: 'Public field work on river sampling in local watersheds.'
                  },
                  {
                    name: 'Bea Test',
                    institution: 'Fixture University',
                    url: 'https://fixture.edu/people/bea',
                    emails: ['bea@fixture.edu'],
                    researchExcerpt: 'Studies recognition and recall in memory tasks.'
                  }
                ]) +
                '})',
              'export async function runReach(...args){',
              ' if (!globalThis.appendPage) return initial(...args);',
              ' const page=runner({facultyPages:[{name:"Chen Example",institution:"Fixture University",url:"https://fixture.edu/people/chen",emails:["chen@fixture.edu"]}]});',
              ' await new Promise(resolve=>{globalThis.releasePage=resolve});',
              ' return page(...args);',
              '}'
            ].join('\n')
          }
        })
      }
    }
  ]
})
// X11 needs a mapped window for Chromium to capture frames under Xvfb.
await writeFile(
  join(dir, 'launch.cjs'),
  'const {app}=require("electron");app.setPath("appData",' +
    JSON.stringify(join(dir, 'data')) +
    ');app.on("browser-window-created",(_,w)=>{w.webContents.setBackgroundThrottling(false);if(process.platform!=="linux")w.show=()=>{}});require("./main/index.cjs")'
)
// Route test directory requests to an
// ephemeral local Worker. The production app has no URL override.
const cleanups = []
let directory, port
async function isolatedWorker() {
  const { setup, origin } = await import(
    new URL('../website/tests/fixtures/directory-runtime.mjs', import.meta.url)
  )
  const fixture = await setup({ after: (fn) => cleanups.unshift(fn) })
  const server = createServer(async (req, res) => {
    try {
      assert.equal(req.method, 'POST')
      assert.match(req.url, /^\/api\/directory\/(mine|publish|withdraw|search|challenge)$/)
      assert.equal(req.headers.authorization, 'Bearer ' + 'A'.repeat(43))
      assert.equal(req.headers.origin, origin)
      let body = ''
      for await (const chunk of req) body += chunk
      const result = await fixture.runtime.dispatchFetch(origin + req.url, {
        method: 'POST',
        headers: {
          Authorization: req.headers.authorization,
          Origin: req.headers.origin,
          'Content-Type': req.headers['content-type'],
          ...Object.fromEntries(
            Object.entries(req.headers).filter(([k]) => k.startsWith('x-directory-'))
          )
        },
        body
      })
      res.writeHead(result.status, { 'Content-Type': result.headers.get('content-type') })
      res.end(await result.text())
    } catch (e) {
      errors.push(e.message)
      res.writeHead(500)
      res.end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  cleanups.unshift(() => new Promise((resolve) => server.close(resolve)))
  port = server.address().port
  return fixture
}
let app, page
const errors = []
const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' })
const click = async (name) => button(name).click()
const text = (s) => page.getByText(s, { exact: typeof s === 'string' }).first()
const api = async () => page.evaluate(() => window.outreachmaxx.spaces.load())
const current = async () => JSON.parse((await api()).saved.json)
const label = (name) => page.getByLabel(name, { exact: true })
const dialog = () => page.getByRole('dialog').last()
const wait = async (test, description) => {
  const end = Date.now() + 6500
  do {
    if (await test()) return
    await new Promise((resolve) => setTimeout(resolve, 75))
  } while (Date.now() < end)
  throw Error(description)
}
// Hold the real registration in the test host. This lets the user change a
// selection while one review is pending, without relying on timing delays.
const holdReview = () =>
  app.evaluate(() => {
    globalThis.pendingReview = { gate: Promise.withResolvers(), recipients: [], completed: [] }
  })
const waitForReview = () =>
  wait(
    () => app.evaluate(() => globalThis.pendingReview.recipients.length === 1),
    'Missing review registration'
  )
const finishReview = async (name) => {
  await app.evaluate(() => globalThis.pendingReview.gate.resolve())
  await wait(() => button(name).isEnabled(), 'Replacement review was not ready')
  return app.evaluate(() => {
    const { recipients, completed } = globalThis.pendingReview
    delete globalThis.pendingReview
    return { recipients, completed }
  })
}
const boot = async () => {
  app = await _electron.launch({
    executablePath: require('electron'),
    args: [
      ...(process.platform === 'linux' ? ['--ozone-platform=x11', '--disable-gpu'] : []),
      join(dir, 'launch.cjs')
    ],
    env: {
      ...process.env,
      OUTREACH_GMAIL_CLIENT_ID: '',
      OUTREACH_GMAIL_CLIENT_SECRET: '',
      OUTREACH_OUTLOOK_CLIENT_ID: '',
      OUTREACH_TEST_STATE: fixture,
      OUTREACH_DIRECTORY_FIXTURE: port ? String(port) : ''
    },
    timeout: 30000
  })
  page = await app.firstWindow()
  page.setDefaultTimeout(process.env.CI ? 15000 : 4800)
  page.on('pageerror', (e) => errors.push(e.message))
  if (process.platform === 'linux') await page.bringToFront()
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await button('Continue locally').waitFor()
  await page.evaluate(() => localStorage.setItem('desktop-view', 'classic'))
  await click('Continue locally')
  await page.locator('.spaces-app').waitFor()
  assert.equal(await button(/^(Classic workspace|Open Spaces)$/).count(), 0)
  assert.equal(await page.locator('.om-view-switch').count(), 0)
}
async function snap(name) {
  await page.evaluate(() => document.fonts.ready)
  await page.evaluate(
    () =>
      new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  )
  await page.screenshot({ path: join(out, name + '.png'), animations: 'disabled', timeout: 15000 })
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  assert.ok(overflow <= 1, 'overflow ' + name + ' ' + overflow)
  console.log('Checked ' + name)
}
async function chooseKey(name, key) {
  await controls(page).choose('AI provider', new RegExp('^' + name))
  await dialog().locator('input[type=password]').fill(key)
  await click('Verify and save')
  await dialog().waitFor({ state: 'hidden' })
}
try {
  if (process.argv.includes('--directory')) directory = await isolatedWorker()
  await boot()
  await page.getByRole('heading', { name: 'AI assistance' }).waitFor()
  await snap('01-drafting')
  await controls(page).choose('AI provider', /^Claude/)
  await dialog().locator('input[type=password]').waitFor()
  await snap('01a-credential')
  await dialog().locator('input[type=password]').fill('invalid-fixture')
  await click('Verify and save')
  await dialog().getByRole('alert').waitFor()
  assert.equal((await api()).ai.anthropic, false)
  await dialog().locator('input[type=password]').fill('fixture-claude')
  await click('Verify and save')
  await dialog().waitFor({ state: 'hidden' })
  assert.equal((await api()).ai.selected.provider, 'anthropic')
  await click('Continue')
  for (const [provider, email] of [
    ['Gmail', 'personal@example.test'],
    ['Gmail', 'school@example.test'],
    ['Outlook', 'work@example.test']
  ]) {
    await click(new RegExp((email === 'school@example.test' ? '^Connect ' : '^Set up ') + provider))
    if (email !== 'school@example.test') {
      const client = page.locator('input[name="clientId"]')
      await client.waitFor()
      await snap('01b-' + provider.toLowerCase())
      if (provider === 'Gmail') {
        await client.fill('invalid')
        await page.locator('input[name="clientSecret"]').fill('fixture-only-secret')
        await click('Save and connect')
        await page.getByText(/Enter a Google desktop client ID/).waitFor()
        await client.fill('desktop.apps.googleusercontent.com')
      } else {
        assert.equal(await page.locator('input[name="clientSecret"]').count(), 0)
        await client.fill('a'.repeat(8) + '-aaaa-4aaa-8aaa-' + 'a'.repeat(12))
      }
      await click('Save and connect')
    }
    await text(email).waitFor()
    const profile = await app.evaluate(({ app }) => app.getPath('userData'))
    const registration = await readFile(join(profile, 'oauth-clients.json'), 'utf8')
    assert.ok(!registration.includes('fixture-only-secret'))
    assert.ok(JSON.parse(registration).OUTREACH_GMAIL_CLIENT_SECRET_ENCRYPTED)
  }
  await page
    .locator('.ox-account-row')
    .filter({ hasText: 'school@example.test' })
    .getByRole('button')
    .click()
  await wait(async () => {
    const { mail } = await api()
    return mail.accounts.find((a) => a.id === mail.defaultId)?.email === 'school@example.test'
  }, 'school default')
  await snap('02-accounts')
  await click('Continue')
  await click(/Import résumé or transcript/)
  await label('Choose documents').setInputFiles({
    name: 'Resume.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(exampleDocuments.Résumé)
  })
  await button(/Save .*detail/).waitFor()
  await snap('02a-import')
  await click(/Save .*detail/)
  await snap('02a-profile')
  assert.equal(await controls(page).combo('Skills').count(), 0)
  await click('Continue')
  await page.getByRole('heading', { name: 'Skills and projects' }).waitFor()
  await button('Remove Python').waitFor()
  assert.match(await label('What you did').inputValue(), /sleep duration/)
  await snap('02a-experience')
  await label('Project or position').fill('Sleep and memory')
  await click('Add another entry')
  await label('Project or position').fill('Garden project')
  await controls(page).combo('Organization').fill('Westbrook High School')
  await controls(page).combo('Your role').fill('Team lead')
  await controls(page).combo('Start date').fill('2025')
  await label('Ongoing').check()
  await controls(page).combo('Skills used').fill('Planning')
  await controls(page).combo('Skills used').press('Enter')
  await label('What you did').fill('I organized the school garden.')
  const preview = page.locator('.ox-setup-preview-field .ox-setup-paper')
  const firstTitle = preview.locator('strong')
  assert.equal(await firstTitle.innerText(), 'Garden project')
  await click(/^Edit entry 1/)
  assert.equal(await firstTitle.innerText(), 'Sleep and memory')
  await click(/^Edit entry 2/)
  assert.match(await preview.innerText(), /2025 – Present/)
  assert.equal(await firstTitle.innerText(), 'Garden project')
  await snap('02a-entry')
  await page.setViewportSize({ width: 1024, height: 700 })
  const compactSetup = await page.evaluate(() => {
    const steps = document.querySelector('.ox-steps')
    const actions = document.querySelector('.ox-step .ox-modal-foot').getBoundingClientRect()
    return {
      outer: document.documentElement.scrollHeight - innerHeight,
      form: steps.scrollWidth - steps.clientWidth,
      footer: actions.bottom - innerHeight
    }
  })
  assert.ok(
    compactSetup.outer <= 1 && compactSetup.form <= 1 && compactSetup.footer <= 1,
    JSON.stringify(compactSetup)
  )
  await page.setViewportSize({ width: 1920, height: 1080 })
  await click('Back')
  await click('Continue')
  await click(/^Edit entry 2/)
  assert.equal(await label('Ongoing').isChecked(), true)
  assert.equal(await label('What you did').inputValue(), 'I organized the school garden.')
  await click('Continue')
  await label('Space name').fill('Spring Research')
  await snap('02b-space')
  await click('Create Space')
  await button('Accelerate searches').waitFor()
  await snap('03-reach')
  const tags = controls(page).combo('Batch keywords')
  for (const [input, matcher] of [
    ['machine learn', /Machine learning.*Topic/i],
    ['Paul', /Paul.*Location/i],
    ['cornell univ', /Cornell University.*Institution/i],
    ['PyTorch', /PyTorch.*Skill/i],
    ['research assist', /Research Assistant.*Role/i]
  ]) {
    await tags.fill(input)
    await page.getByRole('option', { name: matcher }).first().waitFor()
    if (input === 'machine learn') await snap('03a-topics')
    await tags.press('Escape')
  }
  await click('Accelerate searches')
  await button(/Sign in with your browser/).waitFor()
  assert.equal(await button('Continue locally').count(), 0)
  await snap('03b-catalog-login')
  await click('Back to Reach')
  await click('Search directories')
  await button('Select 2 ready').waitFor()
  await snap('04-results')
  await click('Select 2 ready')
  await click('Prepare 2 drafts')
  await label('Email body').waitFor()
  assert.equal((await read()).calls.length, 2)
  await wait(async () => {
    const saved = (await api()).saved
    if (!saved) return false
    const w = JSON.parse(saved.json)
    return w.spaces[0].people.length === 2 && w.spaces[0].people.every((p) => !!p.draft)
  }, 'drafts saved')
  const workspace = await current()
  const people = workspace.spaces[0].people
  assert.equal(people.length, 2)
  assert.notEqual(people[0].draft.body, people[1].draft.body)
  assert.ok(people.every((p) => p.draft.sender === 'Gmail:school@example.test'))
  assert.equal((await api()).saved.files.length, 1)
  assert.equal((await read()).sends, undefined)
  await snap('05-personal')
  const callsBefore = (await read()).calls.length
  await click(/Jordan Reed Your profile/)
  await click('Customize drafts')
  await text(/Public field work on river sampling/).waitFor()
  await controls(page).choose('Preview recipient', /^Bea Test/)
  await text(/Studies recognition and recall/).waitFor()
  await snap('05a-sources')
  await click('Cancel')
  assert.equal((await read()).calls.length, callsBefore)
  await app.close()
  await boot()
  await click('Spring Research')
  await click(/^Inbox/)
  await text('No replies yet').waitFor()
  await snap('04a-empty')
  await click(/^Drafts/)
  await click('Attach file')
  await click(/^Use profile résumé/)
  await snap('06-reopened-resume')
  await click('Attach to 1 draft')
  await button('Remove attachment').waitFor()
  await label('Select all drafts').check()
  await label('Search drafts').fill('Ari Widget')
  assert.ok(await label('Select draft for Ari Widget').isChecked())
  assert.equal(await label('Select draft for Bea Test').count(), 0)
  await click('Clear search drafts')
  assert.ok(await label('Select draft for Ari Widget').isChecked())
  assert.ok(!(await label('Select draft for Bea Test').isChecked()))
  await snap('06a-draft-selection')
  await label('Select draft for Bea Test').check()
  await click('Review batch')
  await snap('07-review')
  await click('Edit')
  assert.equal((await read()).sends, undefined)
  await label('Email body').fill(
    'An edited question about the river sampling project. Could I help with field observations?'
  )
  await holdReview()
  await click('Review batch')
  await waitForReview()
  await label('Include Bea Test').uncheck()
  await dialog().getByText('Checking selection…').waitFor()
  await snap('07a-change')
  assert.ok(await button('Send 1 email').isDisabled())
  const reviews = await finishReview('Send 1 email')
  assert.deepEqual(reviews.recipients, [
    ['ari@fixture.edu', 'bea@fixture.edu'],
    ['ari@fixture.edu']
  ])
  assert.deepEqual(reviews.completed, [2, 1])
  assert.equal((await read()).sends, undefined)
  await click('Send 1 email')
  await wait(async () => !!(await read()).sends?.length, 'No fixture delivery')
  await wait(
    async () => (await api()).mail.deliveries.some((d) => d.status === 'sent'),
    'No sent status'
  )
  const sent = (await read()).sends
  assert.equal(sent.length, 1)
  assert.equal(sent[0].account.email, 'school@example.test')
  assert.equal(sent[0].draft.to, 'ari@fixture.edu')
  assert.match(sent[0].draft.body, /edited question/)
  assert.equal(sent[0].draft.attachments[0].name, 'Resume.txt')
  await click('Sent')
  await text(/An edited question/).waitFor()
  await snap('08-sent')
  await change({
    replyBody: 'Can we meet to discuss field samples on Wednesday?',
    replyStage: 'Interview'
  })
  await click(/^Inbox/)
  await click('Sync mail')
  await text(/Can we meet/).waitFor()
  await snap('09-inbox')
  await click(/^Fixture University/)
  await text('2018–2022 Researcher at Test Labs').waitFor()
  await text('https://linkedin.com/in/ari-widget').waitFor()
  await page.locator('.ox-detail-title img').waitFor()
  await snap('09a-profile')
  await click('Edit career history')
  await label('Career history').fill('2017–2021 · Lab analyst (confirmed)')
  assert.equal(await label('Full name').inputValue(), 'Ari Widget')
  await snap('09b-edit')
  await click('Remove photo')
  await click('Save contact')
  await click(/^Fixture University/)
  await click('Refresh public details')
  await text('Public details checked.').waitFor()
  await text('2017–2021 · Lab analyst (confirmed)').waitFor()
  assert.equal(await page.locator('.ox-detail-title img').count(), 0)
  await click('Settings')
  await controls(page).choose('AI provider', /^OpenRouter/)
  await click('Use an API key')
  await dialog().locator('input[type=password]').fill('fixture-bad')
  await click('Verify and save')
  await dialog().getByRole('alert').waitFor()
  assert.equal((await api()).ai.openrouter, false)
  assert.equal((await api()).ai.selected.provider, 'anthropic')
  await click('Cancel')
  await change({ routerUnavailable: true })
  await controls(page).choose('AI provider', /^OpenRouter/)
  await page.getByText(/No free models meet/).waitFor()
  await click('Use an API key')
  await dialog().locator('input[type=password]').fill('fixture-router')
  await click('Verify and save')
  await dialog().waitFor({ state: 'hidden' })
  assert.equal((await api()).ai.openrouter, true)
  assert.equal((await api()).ai.selected.provider, 'anthropic')
  assert.equal((await api()).ai.routerRoute, undefined)
  await change({ routerUnavailable: false })
  await controls(page).choose('AI provider', /^OpenRouter/)
  await click('Use this model')
  await dialog().waitFor({ state: 'hidden' })
  const router = (await api()).ai.selected
  assert.equal(router.provider, 'openrouter')
  assert.equal(router.route.endpoint, 'fixture/us')
  await controls(page).choose('AI provider', /^Without AI/)
  await wait(async () => !(await api()).ai.selected, 'manual while retaining router')
  assert.deepEqual((await api()).ai.routerRoute, router.route)
  await change({ routerHost: 'New host' })
  await controls(page).choose('AI provider', /^OpenRouter/)
  await page.getByText(/model host changed/).waitFor()
  assert.equal((await api()).ai.selected, undefined)
  assert.equal((await api()).ai.openrouter, true)
  await change({ routerHost: 'Example' })
  await controls(page).choose('AI provider', /^OpenRouter/)
  await wait(
    async () => (await api()).ai.selected?.provider === 'openrouter',
    'restore route from picker'
  )
  assert.deepEqual((await api()).ai.selected, router)
  assert.equal(await page.getByRole('dialog').count(), 0)
  const routerDraft = await page.evaluate(
    (selection) =>
      window.outreachmaxx.spaces.generate({
        selection,
        goal: 'Research',
        topics: 'vehicles',
        person: {
          name: 'Casey',
          role: 'Engineer',
          org: 'City',
          area: 'Traffic',
          excerpt: 'Counts vehicles.'
        },
        fields: { notes: 'SECRET-PRIVATE' },
        previous: ['SECRET-PRIVATE']
      }),
    router
  )
  assert.equal(routerDraft.subject, 'Vehicle traffic')
  assert.equal(JSON.parse(await readFile(fixture, 'utf8')).routerCalls, 1)
  assert.match(await controls(page).combo('AI provider').innerText(), /OpenRouter/)
  await click('Change model')
  await click(/^Paid/)
  await label('Search OpenRouter models').fill('Prem')
  const acceptRates = label('Allow paid requests at these rates using my OpenRouter credits.')
  assert.equal(await button('Use paid model').isDisabled(), true)
  await acceptRates.check()
  await controls(page).choose('OpenRouter host', /^Example US/)
  assert.equal(await acceptRates.isChecked(), false)
  await acceptRates.check()
  await snap('09c-paid')
  await click('Use paid model')
  await dialog().waitFor({ state: 'hidden' })
  const paidRoute = (await api()).ai.selected.route
  assert.deepEqual(paidRoute.pricing, { input: 2, output: 8 })
  assert.equal(paidRoute.host, 'Example US')
  assert.equal((await read()).routerCalls, 1)
  await controls(page).choose('AI provider', /^Without AI/)
  await wait(async () => !(await api()).ai.selected, 'manual after paid selection')
  await controls(page).choose('AI provider', /^OpenRouter/)
  await button('Use paid model').waitFor()
  assert.equal(await button('Use paid model').isDisabled(), true)
  await click(/^Free/)
  await click('Use this model')
  await dialog().waitFor({ state: 'hidden' })
  assert.deepEqual((await api()).ai.selected, router)
  await click('OpenRouter options')
  await click('Remove')
  await click('Remove key')
  await dialog().waitFor({ state: 'hidden' })
  assert.equal((await api()).ai.openrouter, false)
  assert.ok(!(await api()).ai.selected)
  assert.equal((await api()).ai.routerRoute, undefined)
  await chooseKey('OpenAI API', 'fixture-openai')
  assert.equal((await api()).ai.selected.provider, 'openai')
  await snap('10-settings')
  await change({ fresh: true })
  const generated = await page.evaluate(() =>
    window.outreachmaxx.spaces.generate({
      selection: { provider: 'openai', model: 'gpt-5-mini' },
      goal: 'Research',
      person: { name: 'Bea Test', role: 'Professor', org: 'Fixture University', area: 'Memory' },
      topics: 'Memory',
      fields: { GPA: 'SECRET-PRIVATE' },
      previous: ['SECRET-PRIVATE']
    })
  )
  assert.match(generated.subject, /memory/)
  const before = (await api()).mail.accounts.find((a) => a.email === 'school@example.test').id
  await click('school@example.test options')
  await click('Disconnect Gmail')
  await click('Disconnect')
  await wait(async () => !(await api()).mail.accounts.some((a) => a.id === before), 'disconnect')
  await click('Add email account')
  await click(/^Connect Gmail/)
  await wait(
    async () =>
      (await api()).mail.accounts.some((a) => a.email === 'school@example.test' && a.id === before),
    'Stable account missing'
  )
  await text('school@example.test').waitFor()
  await click('Dark')
  await page.setViewportSize({ width: 1120, height: 760 })
  await snap('11-compact')
  if (process.platform === 'linux') await page.bringToFront()
  await page.setViewportSize({ width: 1920, height: 1080 })
  await click(/^Inbox/)
  await click('Reply')
  assert.equal(await controls(page).combo('Sending account').isDisabled(), true)
  assert.match(await controls(page).combo('Sending account').innerText(), /school@example.test/)
  const originalReply = 'Wednesday works well for me. Would 3 pm fit your schedule?'
  await label('Email body').fill(originalReply)
  await click('Review email')
  await wait(() => button(/^Send (email|and next)$/).isEnabled(), 'Missing reply approval')
  await change({ replyNumber: 2, replyBody: 'Could we make it Friday instead?' })
  await page.evaluate(async () => {
    await window.outreachmaxx.syncMail()
  })
  await dialog().getByRole('button', { name: 'Read reply' }).waitFor()
  await dialog().getByText('New reply from Ari Widget').waitFor()
  assert.equal(await dialog().getByRole('button', { name: /^Send/ }).count(), 0)
  assert.equal((await read()).sends.length, 1)
  await snap('11a-new-reply')
  await click('Read reply')
  await text(/Could we make it Friday/).waitFor()
  await click('Open draft')
  assert.equal(await label('Email body').inputValue(), originalReply)
  const revisedReply = 'Friday works well for me. Would 3 pm fit your schedule?'
  await label('Email body').fill(revisedReply)
  await click('Review email')
  await click(/^Send (email|and next)$/)
  await wait(async () => (await read()).sends?.length === 2, 'Reply not sent')
  const reply = (await read()).sends.at(-1)
  assert.equal(reply.account.id, before)
  assert.equal(reply.draft.inReplyTo, '<reply-2@fixture>')
  assert.equal(reply.draft.body, revisedReply)
  console.log('A new reply paused review. Only the revised draft reached the latest message.')
  assert.equal(reply.draft.projectId, sent[0].draft.projectId)
  await app.evaluate(() => globalThis.activateSyntheticMember())
  await click('Reach')
  await click('Accelerate searches')
  const catalog = async (input) =>
    page.evaluate((action) => window.outreachmaxx.spaces.directory(action), input)
  await button('Enable shared catalog').waitFor()
  await assert.rejects(
    catalog({ action: 'search', query: 'Memory', limit: 5 }),
    /Enable the shared catalog/
  )
  await assert.rejects(catalog({ action: 'publish', people: [] }), /Enable the shared catalog/)
  await assert.rejects(
    catalog({ action: 'enable', accepted: true, revision: 'unknown', device: true }),
    /current catalog terms/
  )
  assert.ok(await button('Enable shared catalog').isDisabled())
  await label('I agree to the Terms of Service and have read the Privacy Policy.').check()
  await snap('11a-catalog')
  await click('Enable shared catalog')
  await button('Verify this Mac').waitFor()
  await assert.rejects(catalog({ action: 'publish', people: [] }), /Verify this Mac/)
  await click('Verify this Mac')
  await text('Signing key verified').waitFor()
  assert.match((await catalog({ action: 'access' })).access.device, /^[A-F0-9]{12}$/)
  await snap('11b-verified')
  await click('Turn off catalog')
  await button('Enable shared catalog').waitFor()
  await assert.rejects(
    catalog({ action: 'search', query: 'Memory', limit: 5 }),
    /Enable the shared catalog/
  )
  await label('I agree to the Terms of Service and have read the Privacy Policy.').check()
  await page.getByRole('checkbox', { name: /Verify this Mac for contributions/ }).check()
  await click('Enable shared catalog')
  await click('Search catalog')
  await click('Share profiles')
  await snap('12-share')
  await dialog()
    .getByRole('checkbox', { name: /Ari Widget/ })
    .check()
  await click('Review selection')
  await snap('12a-consent')
  if (directory) {
    await click('Share 1 profile')
    await text('1 profile awaiting review.').waitFor()
    const search = async () =>
      (await directory.call('search', { query: 'memory', limit: 5 }, 'B')).items
    assert.deepEqual(await search(), [])
    const queued = (await directory.call('mine')).items[0]
    assert.equal(queued.review, 'pending')
    await directory.approve(queued.id)
    const results = await search()
    assert.equal(results.length, 1)
    assert.equal(results[0].email, 'ari@fixture.edu')
    assert.doesNotMatch(
      JSON.stringify(results),
      /Lab analyst|Jordan|resume|member0|private fixture|linkedin/i
    )
    // An existing consent and key fingerprint must not grant publishing on
    // a device without the helper. Browsing and withdrawal stay available.
    await click('Close')
    await app.evaluate(() => {
      process.env.OUTREACH_TEST_NO_SIGNER = '1'
    })
    assert.equal((await api()).sharedDirectory, 'search')
    const access = (await catalog({ action: 'access' })).access
    assert.equal(access.canSign, false)
    assert.equal(access.device, undefined)
    await assert.rejects(catalog({ action: 'publish', people: [] }), /hardware-backed signing key/)
    await assert.rejects(
      catalog({ action: 'enable', accepted: true, revision: access.revision, device: true }),
      /hardware-backed signing key/
    )
    await click('Back to Reach')
    await click('Settings')
    await click('Catalog settings')
    await text('Search only').waitFor()
    assert.equal(await button('Verify this Mac').count(), 0)
    await click('Search catalog')
    await label('Search shared profiles').waitFor()
    assert.equal(await button('Share profiles').count(), 0)
    await label('Search shared profiles').fill('memory')
    await dialog().getByRole('button', { name: 'Search', exact: true }).click()
    await button('In Space').waitFor()
    await snap('12b-directory')
    await click('My contributions')
    await click('Load contributions')
    await click('Withdraw')
    await text(/Contribution withdrawn/).waitFor()
    assert.deepEqual(await search(), [])
    assert.equal((await directory.bucket.list()).objects.length, 0)
    const { email, role, name, org, website } = results[0]
    const published = await directory.call(
      'publish',
      { people: [{ email, role, name, org, website }] },
      'B'
    )
    assert.equal(published.items.length, 1)
    await directory.approve(published.items[0].id)
    console.log(
      'Verified cross-member sharing, search and withdrawal through a local Worker, D1 and R2.'
    )
  } else await click('Back')
  await click('Close')
  await click(/^Drafts/)
  await click('Attach file')
  await click(/^Use profile résumé/)
  await click('Attach to 1 draft')
  await button('Remove attachment').waitFor()
  await change({ unconfirmed: true })
  await click('Review email')
  const sendSingle = /^Send (email|and next)$/
  await wait(() => button(sendSingle).isEnabled(), 'Initial single review was not ready')
  await dialog().getByText('Resume.txt', { exact: true }).waitFor()
  await snap('12b-undo-ready')
  await holdReview()
  await dialog().getByRole('button', { name: 'Undo', exact: true }).click()
  await waitForReview()
  assert.equal(await dialog().getByText('Resume.txt', { exact: true }).count(), 0)
  assert.ok(await button(sendSingle).isDisabled())
  assert.equal((await read()).sends.length, 2)
  await dialog().getByText('Checking email…').waitFor()
  await snap('12b-undo-pending')
  const updated = await finishReview(sendSingle)
  assert.deepEqual(updated.recipients, [['bea@fixture.edu']])
  assert.deepEqual(updated.completed, [1])
  await click(sendSingle)
  await text(/Delivery is unconfirmed/).waitFor()
  const afterUndo = (await read()).sends.at(-1).draft
  assert.equal(afterUndo.to, 'bea@fixture.edu')
  assert.deepEqual(afterUndo.attachments, [])
  console.log('Undo invalidated the open review. The removed file was absent at delivery.')
  assert.equal(await label('Email body').getAttribute('readonly'), '')
  assert.equal(await label('Select all drafts').isDisabled(), true)
  assert.equal(await button('Review email').count(), 0)
  assert.equal(await button('Discard draft').count(), 0)
  assert.equal(await button('Attach file').count(), 0)
  assert.equal((await read()).sends.length, 3)
  await snap('12c-recovery')
  await change({ unconfirmed: false, checkSent: true })
  await click('Sync mail')
  await wait(
    async () => (await api()).mail.deliveries.filter((d) => d.status === 'sent').length === 3,
    'Missing recovered sent message'
  )
  await wait(
    async () => (await current()).spaces[0].people.every((p) => !p.draft),
    'Held draft remained after recovery'
  )
  assert.equal((await read()).sends.length, 3)
  console.log('Recovered unconfirmed delivery from Sent without a retry.')
  await click('Create a Space')
  await click('Internship')
  await label('Space name').fill('Summer Internships')
  await controls(page).combo('Fields of interest').fill('Software')
  await click('Create Space')
  await button('Search openings').waitFor()
  await snap('13-internships')
  await click('Search openings')
  await button(/1 opening/).waitFor()
  await text('Software engineering intern').waitFor()
  await snap('14-listings')
  await click('Back to Reach')
  await click('Contacts')
  await click('Add contact')
  await snap('15-add')
  await click('Cancel')
  await click('Settings')
  await click('Light')
  await click(/Jordan Reed Your profile/)
  await text('Saved résumé').waitFor()
  await snap('16-saved-resume')
  await click('Edit projects and experience')
  await click(/^Edit entry 2/)
  assert.equal(await controls(page).combo('Your role').inputValue(), 'Team lead')
  assert.equal(await label('End date').isDisabled(), true)
  await snap('16a-editor')
  await click('Remove entry')
  await click('Undo')
  await label('Project or position').fill('Unsaved change')
  await click('Cancel')
  await click('Edit projects and experience')
  await click(/^Edit entry 2/)
  assert.equal(await label('Project or position').inputValue(), 'Garden project')
  await label('Project or position').fill('Campus garden')
  await click('Save changes')
  await wait(
    async () => (await current()).profile.experience?.[1]?.title === 'Campus garden',
    'Saved structured experience'
  )
  await click('Add school')
  await controls(page).combo('School or organization').fill('Paul Wharton')
  const suggestion = (name) => page.getByRole('option', { name }).first()
  await suggestion(/Wharton High School.*Tampa/).waitFor()
  await snap('16b-school')
  await controls(page).combo('School or organization').press('Enter')
  assert.equal(
    await controls(page).combo('School or organization').inputValue(),
    'Wharton High School'
  )
  assert.match(await controls(page).combo('Your level').innerText(), /High school/)
  await controls(page).combo('Program or major').fill('Bioengin')
  await suggestion(/Bioengineering and Biomedical Engineering/).click()
  await controls(page).combo('Coursework').fill('01005')
  await suggestion(/English Language and Composition/).click()
  await controls(page).combo('Awards').fill('Dean')
  await suggestion(/Dean’s List/).click()
  await snap('16c-academics')
  await click('Cancel')
  await click('Remove')
  await click('Remove résumé')
  await wait(async () => !(await current()).profile.resume, 'Remove résumé')
  await click('Home')
  await snap('17-home')
  if (directory) {
    await click('Create a Space')
    await label('Space name').fill('Fall Research')
    await controls(page).combo('Research topics').fill('Memory')
    await click('Create Space')
    await click('Search shared catalog')
    await label('Search shared profiles').fill('memory')
    await dialog().getByRole('button', { name: 'Search', exact: true }).click()
    await click('Verify and add')
    await wait(
      async () => !!(await current()).spaces.find((s) => s.name === 'Fall Research')?.people.length,
      'Shared profile was not added'
    )
    const imported = (await current()).spaces.find((s) => s.name === 'Fall Research').people[0]
    assert.equal(imported.previous, 'Spring Research')
    assert.equal(imported.decision, 'Needs review')
    assert.equal(imported.messages.length, 0)
    assert.equal(imported.draft, undefined)
    assert.equal(imported.notes, '')
    assert.equal((await read()).sends.length, 3)
    console.log(
      'Verified a second member’s profile from source, held for manual review and flagged prior contact.'
    )
  }
  if (await dialog().count()) await click('Close dialog')
  await click('Spring Research')
  await click(/^View batch ·/)
  const firstRow = label('Select Ari Widget')
  await firstRow.check()
  const beforePage = (await current()).spaces.find((s) => s.name === 'Spring Research')
  await app.evaluate(() => {
    globalThis.appendPage = true
  })
  const holdPage = async () =>
    wait(() => app.evaluate(() => !!globalThis.releasePage), 'source pending')
  const releasePage = async () =>
    app.evaluate(() => {
      globalThis.releasePage()
      delete globalThis.releasePage
    })
  await click('Search deeper')
  await holdPage()
  assert.ok(await firstRow.isChecked())
  await click('Stop search')
  await releasePage()
  assert.ok(await firstRow.isChecked())
  await click('Resume search')
  await holdPage()
  await releasePage()
  await label('Select Chen Example').waitFor()
  assert.ok(await firstRow.isChecked())
  await click('Search deeper')
  await holdPage()
  await releasePage()
  await button('Stop search').waitFor({ state: 'hidden' })
  await page.locator('[data-live-busy=false]').waitFor()
  const afterPage = (await current()).spaces.find((s) => s.name === 'Spring Research')
  assert.deepEqual(
    afterPage.batches.map((b) => b.id),
    beforePage.batches.map((b) => b.id)
  )
  assert.equal(afterPage.people.length, beforePage.people.length + 1)
  assert.equal(afterPage.people.at(-1).batchId, beforePage.batches[0].id)
  assert.ok(await firstRow.isChecked())
  console.log('Verified in-place Search deeper, stop, resume and duplicate-only page.')
  const contactFilter = label('Filter contacts')
  const newRow = label('Select Chen Example')
  await newRow.check()
  await contactFilter.fill('Ari')
  assert.ok(await firstRow.isChecked())
  assert.equal(await newRow.count(), 0)
  await click('Refresh sources')
  await holdPage()
  assert.ok(await firstRow.isChecked())
  await releasePage()
  await button('Stop search').waitFor({ state: 'hidden' })
  await page.locator('[data-live-busy=false]').waitFor()
  assert.equal(await contactFilter.inputValue(), 'Ari')
  await contactFilter.fill('')
  assert.ok(await firstRow.isChecked())
  assert.equal(await newRow.isChecked(), false)
  const refreshed = (await current()).spaces.find((s) => s.name === 'Spring Research')
  assert.deepEqual(refreshed.people, afterPage.people)
  assert.deepEqual(
    refreshed.batches.map((b) => b.id),
    beforePage.batches.map((b) => b.id)
  )
  console.log(
    'Verified selection through filtering and refresh. Hidden contacts stayed deselected.'
  )
  await click('Search deeper')
  await holdPage()
  await click('Home')
  await releasePage()
  await page.locator('[data-live-busy=false]').waitFor()
  await click('Spring Research')
  await click(/^View batch ·/)
  await newRow.waitFor()
  const returned = (await current()).spaces.find((s) => s.name === 'Spring Research')
  assert.deepEqual(returned.people, afterPage.people)
  assert.deepEqual(
    returned.batches.map((b) => b.id),
    beforePage.batches.map((b) => b.id)
  )
  console.log('Verified the saved batch after navigating away during Search deeper.')
  assert.deepEqual(errors, [])
  console.log('PASS connected Spaces desktop journey. Only isolated fixture providers were used.')
} catch (e) {
  console.error('Connected failure', e.message, e.stack?.split('\n').slice(0, 4).join('\n'))
  if (page && !page.isClosed()) {
    console.error('Renderer errors', errors)
    console.error(
      'Window',
      await page.evaluate(() => ({
        visibility: document.visibilityState,
        focused: document.hasFocus(),
        width: innerWidth,
        height: innerHeight
      }))
    )
    console.error((await page.locator('body').innerText()).slice(-1200))
    await page.screenshot({ path: join(out, 'failed.png') }).catch(() => {})
  }
  throw e
} finally {
  if (app) await app.evaluate(({ app }) => app.exit(0)).catch(() => {})
  await app?.close().catch(() => {})
  for (const cleanup of cleanups) await cleanup()
  await rm(dir, { recursive: true, force: true })
}
