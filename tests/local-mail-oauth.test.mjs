import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { mkdtemp, writeFile, readFile, stat, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'

async function harness({ packaged = false, clients = {} } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'local-mail-oauth-'))
  const key = randomUUID()
  globalThis[key] = { url: null }
  const result = await build({
    stdin: {
      contents: "export * from './src/main/email-service'; export * from './src/main/oauth-config'",
      resolveDir: process.cwd()
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    define: {
      __DESKTOP_CLIENTS__: JSON.stringify(clients),
      'process.platform': JSON.stringify('darwin')
    },
    plugins: [
      {
        name: 'local-fixture',
        setup(b) {
          b.onResolve({ filter: /^(electron|\.\/secure-storage)$/ }, (a) => ({
            path: a.path,
            namespace: 'fixture'
          }))
          b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents: `export const app={isPackaged:${packaged},getName:()=> 'OutreachMaxx',getPath:()=>${JSON.stringify(dir)}};export const shell={openExternal:async url=>{globalThis[${JSON.stringify(key)}].url=url}};export const safeStorage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from('protected:'+s),decryptString:b=>{const s=b.toString();if(!s.startsWith('protected:'))throw Error();return s.slice(10)}}`
          }))
        }
      }
    ]
  })
  const file = join(dir, 'service.mjs')
  await writeFile(file, result.outputFiles[0].text)
  return {
    dir,
    state: globalThis[key],
    service: await import(pathToFileURL(file).href),
    async close() {
      const service = await import(pathToFileURL(file).href)
      service.cancelEmailConnection()
      delete globalThis[key]
      await rm(dir, { recursive: true, force: true })
    }
  }
}
const microsoftId = '11111111-1111-4111-8111-111111111111'
test('local registration preserves both providers, protects Google secret, and rejects invalid/corrupt updates', async () => {
  const h = await harness()
  try {
    await Promise.all([
      h.service.configureOAuthClient('gmail', {
        clientId: 'original.apps.googleusercontent.com',
        clientSecret: 'synthetic-secret'
      }),
      h.service.configureOAuthClient('outlook', { clientId: microsoftId })
    ])
    const path = join(h.dir, 'oauth-clients.json')
    const raw = await readFile(path, 'utf8')
    assert.ok(!raw.includes('synthetic-secret'))
    assert.equal(JSON.parse(raw).OUTREACH_OUTLOOK_CLIENT_ID, microsoftId)
    assert.equal(h.service.readOAuthClient('gmail').clientSecret, 'synthetic-secret')
    if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o600)
    await assert.rejects(
      h.service.configureOAuthClient('gmail', { clientId: 'https://attacker.test' })
    )
    assert.equal(await readFile(path, 'utf8'), raw)
    await writeFile(path, 'corrupt')
    await assert.rejects(
      h.service.configureOAuthClient('outlook', { clientId: microsoftId }),
      /unreadable/
    )
    assert.equal(await readFile(path, 'utf8'), 'corrupt')
  } finally {
    await h.close()
  }
})
for (const provider of ['gmail', 'outlook']) {
  test(provider + ' returns a branded cancellation without exchanging a code', async () => {
    const h = await harness({ packaged: true })
    try {
      await h.service.configureOAuthClient(
        provider,
        provider === 'gmail'
          ? {
              clientId: 'original.apps.googleusercontent.com',
              clientSecret: 'original-desktop-value'
            }
          : { clientId: microsoftId }
      )
      const declined = assert.rejects(h.service.authorizeEmail(provider), /not granted/)
      for (let i = 0; !h.state.url && i < 100; i++) await new Promise((r) => setTimeout(r, 5))
      const launch = new URL(h.state.url)
      assert.equal(launch.origin, 'https://outreachmaxx.org')
      const auth = new URL(new URLSearchParams(launch.hash.slice(1)).get('authorization'))
      const cb = new URL(auth.searchParams.get('redirect_uri'))
      cb.searchParams.set('state', auth.searchParams.get('state'))
      cb.searchParams.set('error', 'access_denied')
      cb.searchParams.set('error_description', 'not-for-display')
      const response = await fetch(cb)
      const html = await response.text()
      assert.equal(response.status, 200)
      assert.match(html, /wasn’t connected/)
      assert.doesNotMatch(html, /not-for-display|access_denied/)
      await declined
      await assert.rejects(readFile(join(h.dir, 'email.v1.enc')), { code: 'ENOENT' })
    } finally {
      await h.close()
    }
  })
  test(`${provider} uses local PKCE and original registration for exchange and refresh`, async () => {
    const h = await harness(),
      originalFetch = globalThis.fetch
    const clientId = provider === 'gmail' ? 'original.apps.googleusercontent.com' : microsoftId
    const requests = []
    try {
      await h.service.configureOAuthClient(provider, {
        clientId,
        ...(provider === 'gmail' ? { clientSecret: 'original-desktop-value' } : {})
      })
      globalThis.fetch = async (url, init) => {
        requests.push({ url: String(url), init })
        if (String(url).includes('/token'))
          return Response.json({
            access_token: 'synthetic-access',
            refresh_token: 'synthetic-refresh',
            expires_in: 3600
          })
        return provider === 'gmail'
          ? Response.json({ email: 'student@example.test', email_verified: true })
          : Response.json({ mail: 'student@example.test' })
      }
      const connection = h.service.authorizeEmail(provider)
      for (let i = 0; !h.state.url && i < 100; i++) await new Promise((r) => setTimeout(r, 5))
      const handoff = new URL(h.state.url)
      assert.equal(handoff.origin, 'https://dev.outreachmaxx.org')
      assert.equal(handoff.pathname, '/desktop/connect')
      assert.equal(handoff.search, '')
      const handoffParams = new URLSearchParams(handoff.hash.slice(1))
      assert.equal(handoffParams.get('provider'), provider)
      const auth = new URL(handoffParams.get('authorization'))
      assert.equal(auth.searchParams.get('client_id'), clientId)
      assert.equal(auth.searchParams.get('code_challenge_method'), 'S256')
      const callback = new URL(auth.searchParams.get('redirect_uri'))
      assert.ok(['localhost', '127.0.0.1'].includes(callback.hostname))
      assert.equal(callback.pathname, provider === 'outlook' ? '/' : '/callback')
      await h.service.configureOAuthClient(provider, {
        clientId:
          provider === 'gmail'
            ? 'replacement.apps.googleusercontent.com'
            : '22222222-2222-4222-8222-222222222222',
        ...(provider === 'gmail' ? { clientSecret: 'replacement-value' } : {})
      })
      callback.searchParams.set('state', auth.searchParams.get('state'))
      callback.searchParams.set('code', 'synthetic-code')
      for (const invalid of ['mismatched', 'duplicate']) {
        const wrong = new URL(callback)
        if (invalid === 'duplicate')
          wrong.searchParams.append('state', auth.searchParams.get('state'))
        else wrong.searchParams.set('state', 'X'.repeat(43))
        const rejected = await originalFetch(wrong)
        assert.equal(rejected.status, 400)
        assert.match(await rejected.text(), /Check your sign-in request/)
        assert.equal(requests.length, 0)
      }
      const result = await originalFetch(callback)
      assert.equal(result.status, 200)
      assert.equal(result.headers.get('cache-control'), 'no-store')
      assert.equal(result.headers.get('referrer-policy'), 'no-referrer')
      assert.match(result.headers.get('content-security-policy'), /frame-ancestors 'none'/)
      const html = await result.text()
      assert.match(html, /Return to OutreachMaxx/)
      assert.match(html, /history\.replaceState/)
      assert.ok(!html.includes(auth.searchParams.get('state')))
      assert.doesNotMatch(html, /synthetic-code|synthetic-access|<script[^>]+src=/)
      const saved = await connection
      assert.equal(saved.email, 'student@example.test')
      assert.equal(saved.provider, provider)
      await assert.rejects(readFile(join(h.dir, 'email.v1.enc')), { code: 'ENOENT' })
      const exchange = requests[0].init.body
      assert.equal(exchange.get('client_id'), clientId)
      assert.equal(
        createHash('sha256').update(exchange.get('code_verifier')).digest('base64url'),
        auth.searchParams.get('code_challenge')
      )
      assert.equal(
        exchange.get('client_secret'),
        provider === 'gmail' ? 'original-desktop-value' : null
      )
      await h.service.refreshSession({ ...saved, expiresAt: 0 })
      const refresh = requests.at(-1).init.body
      assert.equal(refresh.get('grant_type'), 'refresh_token')
      assert.equal(refresh.get('client_id'), clientId)
      assert.equal(
        refresh.get('client_secret'),
        provider === 'gmail' ? 'original-desktop-value' : null
      )
      assert.equal(requests.length, 3)
      assert.ok(
        requests.every(
          (r) =>
            r.url.startsWith(
              provider === 'gmail'
                ? 'https://oauth2.googleapis.com/'
                : 'https://login.microsoftonline.com/'
            ) ||
            r.url.startsWith(
              provider === 'gmail'
                ? 'https://openidconnect.googleapis.com/'
                : 'https://graph.microsoft.com/'
            )
        )
      )
    } finally {
      globalThis.fetch = originalFetch
      h.service.cancelEmailConnection()
      await h.close()
    }
  })
}

for (const packaged of [true, false]) {
  test(
    (packaged ? 'installed' : 'development') + ' mail connects only with an explicit registration',
    async () => {
      const keys = [
        'OUTREACH_GMAIL_CLIENT_ID',
        'OUTREACH_GMAIL_CLIENT_SECRET',
        'OUTREACH_OUTLOOK_CLIENT_ID'
      ]
      const saved = keys.map((k) => process.env[k])
      const h = await harness({ packaged })
      try {
        for (const k of keys) delete process.env[k]
        assert.deepEqual((await h.service.getEmailStatus()).available, {
          gmail: false,
          outlook: false
        })
        await assert.rejects(h.service.authorizeEmail('gmail'), /Set up/)
        assert.equal(h.state.url, null)
        process.env.OUTREACH_GMAIL_CLIENT_ID = 'desktop.apps.googleusercontent.com'
        assert.equal((await h.service.getEmailStatus()).available.gmail, false)
        process.env.OUTREACH_GMAIL_CLIENT_SECRET = 'runtime-value'
        process.env.OUTREACH_OUTLOOK_CLIENT_ID = microsoftId
        assert.deepEqual((await h.service.getEmailStatus()).available, {
          gmail: true,
          outlook: true
        })
        await h.service.configureOAuthClient('gmail', {
          clientId: 'saved.apps.googleusercontent.com',
          clientSecret: 'stored-value'
        })
        assert.equal(h.service.readOAuthClient('gmail').clientSecret, 'stored-value')
        await assert.rejects(h.service.configureOAuthClient('unknown', { clientId: microsoftId }))
        await assert.rejects(
          h.service.configureOAuthClient('gmail', { clientId: 'a.apps.googleusercontent.com' })
        )
        assert.equal(
          h.service.readOAuthClient('gmail').clientId,
          'saved.apps.googleusercontent.com'
        )
        process.env.OUTREACH_OUTLOOK_CLIENT_ID = 'invalid'
        assert.equal((await h.service.getEmailStatus()).available.outlook, false)
      } finally {
        keys.forEach((k, i) => {
          if (saved[i] === undefined) delete process.env[k]
          else process.env[k] = saved[i]
        })
        await h.close()
      }
    }
  )
}

test('official Outlook client works without registration and a custom client can be removed', async () => {
  const h = await harness({ packaged: true, clients: { outlook: microsoftId } })
  try {
    const initial = await h.service.getEmailStatus()
    assert.equal(initial.available.outlook, true)
    assert.equal(initial.custom.outlook, false)
    assert.equal(initial.managed.outlook, true)
    assert.deepEqual(h.service.readOAuthClient('outlook'), { clientId: microsoftId })
    const custom = randomUUID()
    await h.service.configureOAuthClient('outlook', { clientId: custom })
    assert.equal(h.service.readOAuthClient('outlook').clientId, custom)
    assert.equal((await h.service.getEmailStatus()).custom.outlook, true)
    await h.service.configureOAuthClient('outlook', null)
    assert.equal(h.service.readOAuthClient('outlook').clientId, microsoftId)
    await assert.rejects(h.service.configureOAuthClient('gmail', null))
  } finally {
    await h.close()
  }
})

test('managed Gmail requires sign-in and renews via the original broker after switching registrations', async (t) => {
  const id = 'official.apps.googleusercontent.com'
  const h = await harness({ packaged: true, clients: { gmail: id } })
  t.after(() => h.close())
  await assert.rejects(h.service.authorizeEmail('gmail'), /Sign in to OutreachMaxx/)
  assert.equal(h.state.url, null)
  await writeFile(
    join(h.dir, 'credentials.v2.enc'),
    'protected:' +
      JSON.stringify({
        version: 1,
        active: null,
        apiKeys: {},
        account: {
          token: 'fixture',
          origin: 'https://outreachmaxx.org',
          expires: Date.now() / 1000 + 600
        }
      })
  )
  const localFetch = globalThis.fetch
  const grants = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (String(url) === 'https://openidconnect.googleapis.com/v1/userinfo')
      return Response.json({ email: 'fixture@example.test', email_verified: true })
    assert.equal(url, 'https://outreachmaxx.org/api/auth/desktop/gmail')
    assert.equal(init.headers.Authorization, 'Bearer fixture')
    assert.equal(init.redirect, 'error')
    const body = JSON.parse(init.body)
    assert.equal(body.client_secret, undefined)
    assert.equal(body.client_id, id)
    grants.push(body.grant_type)
    return Response.json({
      access_token: 'synthetic',
      refresh_token: 'synthetic',
      expires_in: 3600
    })
  })
  const result = h.service.authorizeEmail('gmail')
  for (let n = 0; n < 100 && !h.state.url; n++) await new Promise((r) => setTimeout(r, 5))
  const auth = new URL(new URLSearchParams(new URL(h.state.url).hash.slice(1)).get('authorization'))
  const cb = new URL(auth.searchParams.get('redirect_uri'))
  cb.searchParams.set('state', auth.searchParams.get('state'))
  cb.searchParams.set('code', 'fixture')
  await localFetch(cb)
  const saved = await result
  assert.equal(saved.managedGmail, true)
  await h.service.configureOAuthClient('gmail', {
    clientId: 'direct.apps.googleusercontent.com',
    clientSecret: 'custom'
  })
  await h.service.refreshSession({ ...saved, expiresAt: 0 })
  assert.deepEqual(grants, ['authorization_code', 'refresh_token'])
  await h.service.configureOAuthClient('gmail', null)
  assert.equal(h.service.readOAuthClient('gmail').managedGmail, true)
})
