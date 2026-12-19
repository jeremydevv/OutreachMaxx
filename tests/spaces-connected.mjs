import { publishState } from './fixtures/publish-state.mjs'
import { PNG } from 'pngjs'
import { captionProblem, layout } from './desktop/layout.mjs'
import { providers } from './desktop/providers.mjs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { _electron } from 'playwright'
import { mkdtemp, mkdir, writeFile, readFile, symlink, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { controls } from './spaces-harness.mjs'
import { exampleDocuments } from './spaces-fixtures.mjs'

const require = createRequire(import.meta.url)
const root = resolve('.')
const native = process.argv.includes('--tauri') ? await import('./desktop/journey.mjs') : undefined
const compare = process.argv.includes('--compare')
const x11 = compare && process.platform === 'linux' && process.env.OMX_TEST_X11_CAPTURE === '1'
const dir = await mkdtemp(join(tmpdir(), native ? 'omx-tauri-' : 'omx-connected-'))
const reviewUpdates = process.argv.includes('--review-updates') || (!native && !compare)
const artifacts = reviewUpdates
  ? 'artifacts/desktop-review' + (process.env.OMX_TEST_DARK ? '-dark' : '')
  : process.argv.includes('--undo-attachment')
    ? 'artifacts/desktop-undo'
    : process.argv.includes('--interrupt-send')
      ? 'artifacts/desktop-interrupted'
      : process.env.OMX_TEST_DARK
        ? 'artifacts/desktop-dark'
        : 'artifacts/desktop'
const out = resolve(
  native
    ? join(artifacts, 'tauri')
    : compare || process.argv.includes('--review-updates')
      ? join(artifacts, 'electron')
      : 'artifacts/spaces-live/connected'
)
const fixture = join(dir, 'fixture.json')
await mkdir(out, { recursive: true })
if (compare) {
  for (const file of await readdir(out))
    if (/^\d[\w-]*\.(png|json)$/.test(file)) await rm(join(out, file))
}
await mkdir(join(dir, 'main'))
await mkdir(join(dir, 'data'))
await writeFile(fixture, '{}', { mode: 0o600 })
const read = async () => JSON.parse(await readFile(fixture, 'utf8'))
const change = async (next) => publishState(fixture, { ...(await read()), ...next })
const holdReference = reviewUpdates && !native
if (holdReference) {
  providers.unshift({
    name: 'pause-reference-review',
    setup(build) {
      build.onResolve({ filter: /^\.\/spaces-store$/ }, ({ importer }) =>
        importer.endsWith('spaces-ipc.ts')
          ? { path: join(root, 'tests/fixtures/review-store.mjs') }
          : undefined
      )
    }
  })
}
if (native) await native.fixture(dir)
else {
  const buildDir = join(root, compare ? '.runtime/desktop/reference-build' : 'out')
  await symlink(join(buildDir, 'preload'), join(dir, 'preload'))
  await symlink(join(buildDir, 'renderer'), join(dir, 'renderer'))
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
    plugins: providers
  })
  // X11 needs a mapped window for Chromium to capture frames under Xvfb.
  await writeFile(
    join(dir, 'launch.cjs'),
    'const {app}=require("electron");app.setPath("appData",' +
      JSON.stringify(join(dir, 'data')) +
      ');app.on("browser-window-created",(_,w)=>{w.webContents.setBackgroundThrottling(false);if(process.platform!=="linux")w.show=()=>{}});require("./main/index.cjs")'
  )
}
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
// Hold the real single-use registration while the selection or attachment
// changes. The sandboxed reference pauses in its fixture service and the
// native test client pauses at its test-only bridge to the same service.
async function holdReview() {
  if (!native) {
    await app.evaluate(() => {
      globalThis.pendingReview = { gate: Promise.withResolvers(), recipients: [], completed: [] }
    })
    return
  }
  await page.evaluate(() => {
    const api = window.outreachmaxx.spaces
    const original = api.prepare
    const recipients = []
    const completed = []
    const gate = new Promise((release) => {
      window.heldReview = { release, recipients, completed, original }
    })
    api.prepare = async (entries) => {
      recipients.push(entries.map((entry) => entry.person.email))
      if (recipients.length === 1) await gate
      const tokens = await original(entries)
      completed.push(entries.length)
      return tokens
    }
  })
}
async function waitForReview() {
  await wait(
    () =>
      native
        ? page.evaluate(() => window.heldReview.recipients.length === 1)
        : app.evaluate(() => globalThis.pendingReview.recipients.length === 1),
    'Missing review registration'
  )
}
async function finishReview(name) {
  if (native) await page.evaluate(() => window.heldReview.release())
  else await app.evaluate(() => globalThis.pendingReview.gate.resolve())
  await wait(async () => !(await button(name).isDisabled()), 'Replacement review was not ready')
  if (!native)
    return app.evaluate(() => {
      const { recipients, completed } = globalThis.pendingReview
      delete globalThis.pendingReview
      return { recipients, completed }
    })
  return page.evaluate(() => {
    const { recipients, completed, original } = window.heldReview
    window.outreachmaxx.spaces.prepare = original
    delete window.heldReview
    return { recipients, completed }
  })
}
const errors = []
const nativeErrors = []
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
const boot = async () => {
  if (native) {
    const session = await native.openJourney(dir, port)
    app = session.app
    nativeErrors.push(app.errors)
    page = session.page
    if (x11) await page.setViewportSize({ width: 1920, height: 1080 })
  } else {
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
    await page.emulateMedia({
      reducedMotion: 'reduce',
      colorScheme: process.env.OMX_TEST_DARK ? 'dark' : 'light'
    })
    if (compare)
      await page.addStyleTag({
        content:
          '*,*::before,*::after,*::backdrop{animation:none!important;transition:none!important;caret-color:transparent!important}'
      })
  }
  await button('Continue locally').waitFor()
  if (compare) await snap('00-signin')
  await page.evaluate(() => localStorage.setItem('desktop-view', 'classic'))
  await click('Continue locally')
  await page.locator('.spaces-app').waitFor()
  assert.equal(await button(/^(Classic workspace|Open Spaces)$/).count(), 0)
  assert.equal(await page.locator('.om-view-switch').count(), 0)
}
async function displayMode(full) {
  if (native) await app.send('display-mode', { full })
  else
    await app.evaluate(({ BrowserWindow }, value) => {
      BrowserWindow.getAllWindows()[0].webContents.send('window:fullscreen', value)
    }, full)
  await wait(
    async () =>
      (await page.evaluate(() =>
        document.documentElement.hasAttribute('data-native-fullscreen')
      )) === full,
    'fullscreen event not handled'
  )
}

async function snap(name) {
  // Capture both engines at rest, including when a dialog appears directly
  // underneath the pointer that opened it in the Playwright reference.
  if (compare && !native) await page.mouse.move(0, 0)
  await page.evaluate(async () => {
    await document.fonts.ready
  })
  if (!native)
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        )
    )
  if (compare) {
    await new Promise((resolve) => setTimeout(resolve, 120))
    // The profile request starts after 450 ms. Both hosts must show the
    // downloaded fixture photo and persist it before we close and reopen.
    if (name === '05-personal')
      await wait(
        () =>
          page.evaluate(() => {
            const photo = document.querySelector('.ox-detail-title img')
            return !!photo?.complete && photo.naturalWidth > 0
          }),
        'Contact photo was not decoded'
      )
    // A mailbox refresh (180 ms) can queue a second draft save after the
    // first acknowledgment. Wait for a quiet interval across both timers.
    let savedSince
    await wait(async () => {
      const states = await page.evaluate(() =>
        [...document.querySelectorAll('.ox-draft-saved')].map((el) => el.textContent.trim())
      )
      if (!states.length) return true
      if (states.some((state) => state !== 'Saved')) savedSince = undefined
      else savedSince ??= Date.now()
      return savedSince !== undefined && Date.now() - savedSince >= 240
    }, 'Draft did not finish saving on ' + name)
    await writeFile(join(out, name + '.json'), JSON.stringify(await page.evaluate(layout)))
  }
  if (!native || process.platform === 'darwin' || x11) {
    const file = join(out, name + '.png')
    // Chromium can submit a blank preview tile after an offscreen resize
    // even when the layout and fonts are ready. Require real text contrast
    // inside the card title. Never substitute pixels from another frame.
    const title =
      compare && /^02a-(?:entry|experience|profile)/.test(name)
        ? await page.evaluate(() => {
            const box = document.querySelector('.ox-setup-paper strong')?.getBoundingClientRect()
            if (!box?.width || !box.height || document.querySelector('dialog:modal')) return null
            return [
              box.left / innerWidth,
              box.top / innerHeight,
              box.right / innerWidth,
              box.bottom / innerHeight
            ]
          })
        : null
    await wait(async () => {
      await page.screenshot({
        path: file,
        animations: 'disabled',
        timeout: 15000
      })
      if (!title) return true
      const { data, width, height } = PNG.sync.read(await readFile(file))
      const [left, top, right, bottom] = title
      let min = 255,
        max = 0
      for (let y = Math.max(0, Math.ceil(top * height)); y < Math.min(height, bottom * height); y++)
        for (
          let x = Math.max(0, Math.ceil(left * width));
          x < Math.min(width, right * width);
          x++
        ) {
          const value = data[4 * (y * width + x) + 1]
          min = Math.min(min, value)
          max = Math.max(max, value)
          if (max - min >= 80) return true
        }
      return false
    }, 'The setup preview did not paint on ' + name)
  }
  if (native && process.platform === 'win32')
    assert.equal(await page.evaluate(captionProblem), null, 'Window controls on ' + name)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  assert.ok(overflow <= 1, 'overflow ' + name + ' ' + overflow)
  console.log('Checked ' + name)
  if (!compare || (process.platform !== 'darwin' && !x11)) return
  if (
    [
      '01-drafting',
      '02-accounts',
      '02a-profile',
      '03-reach',
      '04-results',
      '07-review',
      '09-inbox',
      '10-settings',
      '17-home'
    ].includes(name)
  ) {
    await displayMode(true)
    try {
      await snap(name + '-fullscreen')
    } finally {
      await displayMode(false)
    }
  }
  if (name === '11-compact') {
    for (const [label, width, height] of [
      ['minimum', 800, 600],
      ['laptop', 1440, 900]
    ]) {
      await page.setViewportSize({ width, height })
      await snap(name + '-' + label)
    }
    await page.setViewportSize({ width: 1120, height: 760 })
  }
}
async function chooseKey(name, key) {
  await controls(page).choose('AI provider', new RegExp('^' + name))
  await dialog().locator('input[type=password]').fill(key)
  await click('Verify and save')
  await dialog().waitFor({ state: 'hidden' })
}
async function runConnected() {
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
    const profile = native
      ? join(dir, 'profile')
      : await app.evaluate(({ app }) => app.getPath('userData'))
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
  // The connection notice is already captured. Dismiss it before editing
  // the profile so its timeout cannot fall between two comparison shots.
  if (compare)
    await page.evaluate(() => {
      document.querySelector('.ox-toast[data-show="true"] [aria-label="Dismiss"]')?.click()
    })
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
  assert.match(await label('Project 1').inputValue(), /sleep duration/)
  await snap('02a-experience')
  await click('Add another project')
  await label('Project 2').fill('I organized the school garden.')
  await click('Back')
  await click('Continue')
  assert.equal(await label('Project 2').inputValue(), 'I organized the school garden.')
  await click('Continue')
  await label('Space name').fill('Spring Research')
  await snap('02b-space')
  await click('Create Space')
  await button('Shared directory').waitFor()
  await snap('03-reach')
  await click('Shared directory')
  await button(/Sign in with your browser/).waitFor()
  assert.equal(await button('Continue locally').count(), 0)
  await click('Close dialog')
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
  if (reviewUpdates) {
    await label('Search drafts').fill('Ari Widget')
    assert(await label('Select draft for Ari Widget').isChecked())
    assert.equal(await label('Select draft for Bea Test').count(), 0)
    await click('Clear search drafts')
    assert(await label('Select draft for Ari Widget').isChecked())
    assert(!(await label('Select draft for Bea Test').isChecked()))
    await snap('06a-draft-selection')
    await label('Select draft for Bea Test').check()
    console.log('Draft filtering kept visible checks and removed the hidden recipient.')
  }
  await click('Review batch')
  if (native && process.argv.includes('--undo-attachment')) {
    const send = button('Send 2 emails')
    await wait(async () => !(await send.isDisabled()), 'Initial review was not ready')
    assert(await page.evaluate(() => !!document.querySelector('.ox-confirm-mail .ox-attachment')))
    // Undo can run inside the modal. Hold the replacement approval so this
    // checks the disabled state as well as the two envelopes that leave it.
    await page.evaluate(() => {
      const api = window.outreachmaxx.spaces
      const original = api.prepare
      const held = new Promise((release) => {
        window.recheck = { release, original }
      })
      api.prepare = async (entries) => {
        window.recheck.files = entries.map((item) => !!item.attachment)
        await held
        return original(entries)
      }
    })
    await click('Undo')
    await wait(
      () => page.evaluate(() => !!window.recheck.files),
      'Undo failed to request an updated review'
    )
    assert(await send.isDisabled())
    assert.deepEqual(
      await page.evaluate(() => ({
        editor: !!document.querySelector('.ox-editor .ox-attachment'),
        review: !!document.querySelector('.ox-confirm-mail .ox-attachment'),
        files: window.recheck.files
      })),
      { editor: false, review: false, files: [false, false] }
    )
    assert.equal((await read()).sends, undefined)
    await page.evaluate(() => {
      window.outreachmaxx.spaces.prepare = window.recheck.original
      window.recheck.release()
      delete window.recheck
    })
    await click('Send 2 emails')
    await wait(async () => (await read()).sends?.length === 2, 'Missing simulated submissions')
    const sent = (await read()).sends
    assert.deepEqual(
      sent.map(({ draft }) => draft.attachments),
      [[], []]
    )
    assert.deepEqual(sent.map(({ draft }) => draft.to).sort(), people.map((p) => p.email).sort())
    console.log('PASS Undo invalidated the open review. Both simulated emails had no attachments.')
    return
  }
  await snap('07-review')
  await click('Edit')
  assert.equal((await read()).sends, undefined)
  await label('Email body').fill(
    'An edited question about the river sampling project. Could I help with field observations?'
  )
  // Hold the first registration across a selection change. Both batches
  // still go through the native service with the isolated provider.
  const overlap = (native && !process.argv.includes('--interrupt-send')) || holdReference
  if (overlap) await holdReview()
  await click('Review batch')
  if (native && process.argv.includes('--interrupt-send')) {
    await change({ holdSubmission: true })
    await click('Send 2 emails')
    await wait(async () => !!(await read()).sends?.length, 'The provider did not receive a message')
    await app.control('crash')
    // The renderer may already have started a new worker to refresh status.
    // Assert the durable recovery transition, not the timing between processes.
    await wait(async () => {
      try {
        return (await api()).mail.deliveries.some((d) => d.status === 'unknown')
      } catch {
        return false
      }
    }, 'Missing uncertain delivery state after interruption')
    const recovered = (await api()).mail.deliveries
    assert.deepEqual(
      recovered.map((d) => d.status),
      ['unknown']
    )
    assert.equal((await read()).sends.length, 1)
    await change({ holdSubmission: false, checkSent: true })
    await page.evaluate(() => window.outreachmaxx.syncMail())
    await wait(
      async () => (await api()).mail.deliveries.some((d) => d.status === 'sent'),
      'Missing receipt after Sent sync'
    )
    assert.equal((await read()).sends.length, 1)
    await app.close()
    await boot()
    assert.deepEqual(
      (await api()).mail.deliveries.map((d) => d.status),
      ['sent']
    )
    assert.equal((await read()).sends.length, 1)
    console.log(
      'PASS interrupted batch. One accepted message, no retry or second delivery, recovered from Sent.'
    )
    return
  }
  if (overlap) await waitForReview()
  await dialog().getByRole('checkbox').last().uncheck()
  if (overlap) {
    await dialog().getByText('Checking selection…').waitFor()
    assert(await button('Send 1 email').isDisabled())
    if (reviewUpdates) await snap('07a-change')
    assert.deepEqual(await finishReview('Send 1 email'), {
      recipients: [['ari@fixture.edu', 'bea@fixture.edu'], ['ari@fixture.edu']],
      completed: [2, 1]
    })
    assert.equal((await read()).sends, undefined)
    console.log('Overlapping review registered only the final selection for confirmation.')
  }
  await click('Send 1 email')
  await wait(async () => !!(await read()).sends?.length, 'No fixture delivery')
  await wait(
    async () => (await api()).mail.deliveries.some((d) => d.status === 'sent'),
    'No sent status'
  )
  const sent = (await read()).sends
  assert.equal(sent.length, 1)
  assert.equal(sent[0].account.email, 'school@example.test')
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
  if (compare)
    await wait(
      () =>
        page.evaluate(() =>
          document
            .querySelector('.ox-toast[data-show="true"]')
            ?.textContent.includes('Mail is up to date')
        ),
      'Missing mail sync confirmation'
    )
  await snap('09-inbox')
  // The Inbox pair includes the sync notice. Dismiss it before moving on
  // so its timer cannot expire halfway through comparing the profile.
  if (compare) {
    await page.evaluate(() => {
      document.querySelector('.ox-toast[data-show="true"] [aria-label="Dismiss"]')?.click()
    })
    await wait(
      () => page.evaluate(() => !document.querySelector('.ox-toast[data-show="true"]')),
      'Mail sync confirmation stayed open'
    )
  }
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
  if (!native && process.platform === 'linux') await page.bringToFront()
  await page.setViewportSize({ width: 1920, height: 1080 })
  await click(/^Inbox/)
  await click('Reply')
  assert.equal(await controls(page).combo('Sending account').isDisabled(), true)
  assert.match(await controls(page).combo('Sending account').innerText(), /school@example.test/)
  if (reviewUpdates) {
    const originalReply = 'Wednesday works well for me. Would 3 pm fit your schedule?'
    await label('Email body').fill(originalReply)
    await click('Review email')
    await wait(
      async () => !(await button(/^Send (email|and next)$/).isDisabled()),
      'Missing reply approval'
    )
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
  } else {
    await label('Email body').fill('Wednesday works well for me. Would 3 pm fit your schedule?')
    await click('Review email')
    await click(/^Send (email|and next)$/)
    await wait(async () => (await read()).sends?.length === 2, 'Reply not sent')
    const reply = (await read()).sends.at(-1)
    assert.equal(reply.account.id, before)
    assert.equal(reply.draft.inReplyTo, '<reply-1@fixture>')
    assert.equal(reply.draft.projectId, sent[0].draft.projectId)
  }
  if (native) await app.control('member')
  else await app.evaluate(() => globalThis.activateSyntheticMember())
  await click('Reach')
  await click('Shared directory')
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
    await click('Find people')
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
  if (reviewUpdates) {
    await click('Attach file')
    await click(/^Use profile résumé/)
    await click('Attach to 1 draft')
    await button('Remove attachment').waitFor()
  }
  await change({ unconfirmed: true })
  await click('Review email')
  const sendSingle = /^Send (email|and next)$/
  if (reviewUpdates) {
    await wait(
      async () => !(await button(sendSingle).isDisabled()),
      'Initial single review was not ready'
    )
    await dialog().getByText('Resume.txt', { exact: true }).waitFor()
    await snap('12b-undo-ready')
    await holdReview()
    await dialog().getByRole('button', { name: 'Undo', exact: true }).click()
    await waitForReview()
    assert.equal(await dialog().getByText('Resume.txt', { exact: true }).count(), 0)
    assert(await button(sendSingle).isDisabled())
    assert.equal((await read()).sends.length, 2)
    await dialog().getByText('Checking email…').waitFor()
    await snap('12b-undo-pending')
    assert.deepEqual(await finishReview(sendSingle), {
      recipients: [['bea@fixture.edu']],
      completed: [1]
    })
  }
  await click(sendSingle)
  await text(/Delivery is unconfirmed/).waitFor()
  if (reviewUpdates) {
    const afterUndo = (await read()).sends.at(-1).draft
    assert.equal(afterUndo.to, 'bea@fixture.edu')
    assert.deepEqual(afterUndo.attachments, [])
    console.log('Undo invalidated the open review. The removed file was absent at delivery.')
  }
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
    await click('Shared directory')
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
  assert.deepEqual(errors, [])
  console.log('PASS connected Spaces desktop journey. Only isolated fixture providers were used.')
}
try {
  await runConnected()
  assert.deepEqual(nativeErrors.flat(), [], 'Native renderer errors')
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
  if (!native && app) await app.evaluate(({ app }) => app.exit(0)).catch(() => {})
  await app?.close().catch(() => {})
  for (const cleanup of cleanups) await cleanup()
  await rm(dir, { recursive: true, force: true })
}
