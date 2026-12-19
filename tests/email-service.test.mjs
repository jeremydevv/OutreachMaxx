import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const dir = await mkdtemp(join(tmpdir(), 'email-tests-'))
const result = await build({
  entryPoints: ['src/main/email-service.ts'],
  bundle: true,
  write: false,
  platform: 'node',
  // Exercise the Mac credential contract through fixtures on every CI host.
  define: { 'process.platform': JSON.stringify('darwin') },
  format: 'esm',
  plugins: [
    {
      name: 'electron-test',
      setup(b) {
        b.onResolve({ filter: /^(electron|\.\/secure-storage)$/ }, () => ({
          path: 'electron',
          namespace: 'fixture'
        }))
        b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
          contents: `export const app={getPath:()=>${JSON.stringify(dir)}};export const shell={openExternal:async()=>{}};export const safeStorage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()}`
        }))
      }
    }
  ]
})
await writeFile(join(dir, 'email.mjs'), result.outputFiles[0].text)
const { encodeMessage, validateMessage, sendWithToken, EmailSendError } = await import(
  pathToFileURL(join(dir, 'email.mjs')).href
)
const msg = {
  to: 'prof@example.edu',
  subject: 'Research — hello',
  body: 'Hello,\nAlex',
  messageId: 'test-id'
}
test('MIME has exact UTF8 message and a stable message ID', () => {
  const mime = Buffer.from(encodeMessage(msg, 'student@example.com'), 'base64url').toString()
  assert.match(mime, /Message-ID: <test-id@outreachmaxx.local>/)
  assert.ok(mime.includes(Buffer.from(msg.body).toString('base64')))
  assert.ok(mime.includes(Buffer.from(msg.subject).toString('base64')))
})
test('mail rejects injected headers and invalid recipients', () => {
  assert.throws(() => validateMessage({ ...msg, to: 'a@x.edu\r\nBcc:other@x.edu' }))
  assert.throws(() => validateMessage({ ...msg, subject: 'hi\nBCC:x@y.com' }))
  assert.throws(() => validateMessage({ ...msg, messageId: 'x\r\ny' }))
})
test('Gmail posts exact MIME and returns provider receipt', async () => {
  const result = await sendWithToken(
    'gmail',
    'fake',
    'student@example.com',
    msg,
    async (url, init) => {
      assert.equal(url, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send')
      assert.equal(init.headers.Authorization, 'Bearer fake')
      assert.equal(JSON.parse(init.body).raw, encodeMessage(msg, 'student@example.com'))
      return Response.json({ id: 'accepted-id' })
    }
  )
  assert.equal(result.providerMessageId, 'accepted-id')
})
test('network loss and server errors are uncertain; auth rejection is definite', async () => {
  for (const response of [
    () => {
      throw Error('network')
    },
    () => new Response('', { status: 503 })
  ])
    await assert.rejects(
      sendWithToken('gmail', 'fake', 'student@example.com', msg, response),
      (e) => e instanceof EmailSendError && e.uncertain
    )
  await assert.rejects(
    sendWithToken(
      'gmail',
      'fake',
      'student@example.com',
      msg,
      async () => new Response('', { status: 401 })
    ),
    (e) => e instanceof EmailSendError && !e.uncertain
  )
})
test('Outlook only treats 202 as provider acceptance', async () => {
  const result = await sendWithToken(
    'outlook',
    'fake',
    'student@example.com',
    msg,
    async (_url, init) => {
      assert.equal(JSON.parse(init.body).message.body.content, msg.body)
      return new Response(null, { status: 202, headers: { 'request-id': 'receipt' } })
    }
  )
  assert.equal(result.providerMessageId, 'receipt')
})

test('OAuth loopback rejects wrong/non-ASCII state, cancel closes callback without saving', async () => {
  process.env.OUTREACH_GMAIL_CLIENT_ID = 'fixture.apps.googleusercontent.com'
  process.env.OUTREACH_GMAIL_CLIENT_SECRET = 'temporary-value'
  // Reload a harness with a captured system-browser URL; no external browser or provider opens.
  const callbackDir = await mkdtemp(join(tmpdir(), 'oauth-loopback-'))
  const key = 'oauth_' + Math.random().toString(36).slice(2)
  globalThis[key] = { url: null }
  const bundled = await build({
    entryPoints: ['src/main/email-service.ts'],
    bundle: true,
    write: false,
    platform: 'node',
    // Exercise the Mac credential contract through fixtures on every CI host.
    define: { 'process.platform': JSON.stringify('darwin') },
    format: 'esm',
    plugins: [
      {
        name: 'callback-fixture',
        setup(b) {
          b.onResolve({ filter: /^(electron|\.\/secure-storage)$/ }, () => ({
            path: 'electron',
            namespace: 'test'
          }))
          b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
            contents: `export const app={getPath:()=>${JSON.stringify(callbackDir)}};export const shell={openExternal:async url=>{globalThis[${JSON.stringify(key)}].url=url}};export const safeStorage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()}`
          }))
        }
      }
    ]
  })
  const file = join(callbackDir, 'email.mjs')
  await writeFile(file, bundled.outputFiles[0].text)
  const service = await import(pathToFileURL(file).href)
  const pending = service.connectEmail('gmail')
  const rejected = assert.rejects(pending, /canceled/)
  while (!globalThis[key].url) await new Promise((r) => setTimeout(r, 5))
  const handoff = new URL(globalThis[key].url)
  const auth = new URL(new URLSearchParams(handoff.hash.slice(1)).get('authorization'))
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256')
  assert.ok(auth.searchParams.get('code_challenge'))
  assert.equal(auth.searchParams.get('access_type'), 'offline')
  const callback = new URL(auth.searchParams.get('redirect_uri'))
  callback.searchParams.set('state', 'é'.repeat(43))
  callback.searchParams.set('code', 'fixture')
  assert.equal((await fetch(callback)).status, 400)
  service.cancelEmailConnection()
  await rejected
  assert.equal((await service.getEmailStatus()).connected, false)
  delete process.env.OUTREACH_GMAIL_CLIENT_ID
  delete process.env.OUTREACH_GMAIL_CLIENT_SECRET
})

test('long Unicode subject uses RFC 2047 words below 75 characters', () => {
  const mime = Buffer.from(
    encodeMessage({ ...msg, subject: '研究について'.repeat(20) }, 'student@example.com'),
    'base64url'
  ).toString()
  const words = mime.match(/=\?UTF-8\?B\?[^?]+\?=/g)
  assert.ok(words.every((word) => word.length <= 75))
  assert.equal(
    words.map((word) => Buffer.from(word.slice(10, -2), 'base64').toString()).join(''),
    '研究について'.repeat(20)
  )
})

test('corrupt email storage still exposes reconnect availability', async () => {
  const service = await import(pathToFileURL(join(dir, 'email.mjs')).href)
  await writeFile(join(dir, 'email.v1.enc'), 'not valid JSON')
  process.env.OUTREACH_GMAIL_CLIENT_ID = 'fixture.apps.googleusercontent.com'
  process.env.OUTREACH_GMAIL_CLIENT_SECRET = 'temporary-value'
  const status = await service.getEmailStatus()
  assert.equal(status.connected, false)
  assert.equal(status.available.gmail, true)
  assert.match(status.error, /reconnect/i)
  delete process.env.OUTREACH_GMAIL_CLIENT_ID
  delete process.env.OUTREACH_GMAIL_CLIENT_SECRET
})

test('disconnect cannot complete while an OAuth credential commit is pending', async () => {
  const callbackDir = await mkdtemp(join(tmpdir(), 'oauth-commit-'))
  const key = 'commit_' + Math.random().toString(36).slice(2)
  let release
  globalThis[key] = {
    url: null,
    atRename: false,
    wait: new Promise((r) => {
      release = r
    })
  }
  const bundled = await build({
    entryPoints: ['src/main/email-service.ts'],
    bundle: true,
    write: false,
    platform: 'node',
    // Exercise the Mac credential contract through fixtures on every CI host.
    define: { 'process.platform': JSON.stringify('darwin') },
    format: 'esm',
    plugins: [
      {
        name: 'commit-fixture',
        setup(b) {
          b.onResolve({ filter: /^(electron|\.\/secure-storage|node:fs\/promises)$/ }, (a) => ({
            path: a.path,
            namespace: 'test'
          }))
          b.onLoad({ filter: /.*/, namespace: 'test' }, (a) => ({
            contents:
              a.path === 'electron' || a.path === './secure-storage'
                ? `export const app={getPath:()=>${JSON.stringify(callbackDir)}};export const shell={openExternal:async url=>{globalThis[${JSON.stringify(key)}].url=url}};export const safeStorage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()}`
                : `import fs from 'node:fs';export const {readFile,writeFile,mkdir,unlink,chmod}=fs.promises;export async function rename(a,b){const s=globalThis[${JSON.stringify(key)}];s.atRename=true;await s.wait;return fs.promises.rename(a,b)}`
          }))
        }
      }
    ]
  })
  const file = join(callbackDir, 'email.mjs')
  await writeFile(file, bundled.outputFiles[0].text)
  const service = await import(pathToFileURL(file).href)
  const originalFetch = globalThis.fetch
  process.env.OUTREACH_GMAIL_CLIENT_ID = 'fixture.apps.googleusercontent.com'
  process.env.OUTREACH_GMAIL_CLIENT_SECRET = 'temporary-value'
  globalThis.fetch = async (url, init) =>
    String(url).includes('oauth2.googleapis.com/token')
      ? Response.json({
          access_token: 'fixture',
          refresh_token: 'fixture-refresh',
          expires_in: 3600
        })
      : String(url).includes('openidconnect.googleapis.com')
        ? Response.json({ email: 'student@example.com', email_verified: true })
        : originalFetch(url, init)
  let connected
  try {
    connected = service.connectEmail('gmail')
    for (let i = 0; !globalThis[key].url && i < 100; i++) await new Promise((r) => setTimeout(r, 5))
    const handoff = new URL(globalThis[key].url)
    const auth = new URL(new URLSearchParams(handoff.hash.slice(1)).get('authorization'))
    const callback = new URL(auth.searchParams.get('redirect_uri'))
    callback.searchParams.set('state', auth.searchParams.get('state'))
    callback.searchParams.set('code', 'fixture-code')
    await originalFetch(callback)
    for (let i = 0; !globalThis[key].atRename && i < 100; i++)
      await new Promise((r) => setTimeout(r, 5))
    assert.equal(globalThis[key].atRename, true)
    await assert.rejects(service.disconnectEmail(), /finishing|connection/i)
    release()
    await connected
    await service.disconnectEmail()
    assert.equal((await service.getEmailStatus()).connected, false)
  } finally {
    release()
    if (connected) await connected.catch(() => {})
    globalThis.fetch = originalFetch
    delete process.env.OUTREACH_GMAIL_CLIENT_ID
    delete process.env.OUTREACH_GMAIL_CLIENT_SECRET
  }
})

test('an incomplete local registration never enables sign-in', async () => {
  const service = await import(pathToFileURL(join(dir, 'email.mjs')).href)
  delete process.env.OUTREACH_GMAIL_CLIENT_ID
  delete process.env.OUTREACH_GMAIL_CLIENT_SECRET
  await writeFile(
    join(dir, 'oauth-clients.json'),
    JSON.stringify({ OUTREACH_GMAIL_CLIENT_ID: 'local-fixture-client' })
  )
  assert.equal((await service.getEmailStatus()).available.gmail, false)
})
