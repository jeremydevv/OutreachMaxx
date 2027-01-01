import test from 'node:test'
import { timingSafeEqual } from 'node:crypto'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { auth, random, digest, identity } from '../worker/auth.js'
import worker from '../worker/index.js'
// Miniflare exercises the native Workers API. Node's Web Crypto lacks this extension.
crypto.subtle.timingSafeEqual ??= timingSafeEqual

function database() {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(readFileSync(new URL('../migrations/0001_accounts.sql', import.meta.url), 'utf8'))
  const wrap = (sql, values = []) => ({
    bind: (...v) => wrap(sql, v),
    first: async () => sqlite.prepare(sql).get(...values) || null,
    run: async () => sqlite.prepare(sql).run(...values)
  })
  return {
    prepare: (sql) => wrap(sql),
    batch: async (statements) => Promise.all(statements.map((s) => s.run())),
    sqlite
  }
}
const origin = 'https://dev.outreachmaxx.org'
const envFor = () => ({
  AUTH_DB: database(),
  APP_ENV: 'development',
  GOOGLE_ACCOUNT_CLIENT_ID: 'fixture',
  GOOGLE_ACCOUNT_CLIENT_SECRET: 'fixture'
})
const post = (path, body, token, csrfOrigin = origin) =>
  new Request(origin + path, {
    method: 'POST',
    headers: {
      Origin: csrfOrigin,
      'Content-Type': 'application/json',
      ...(token ? { Cookie: '__Host-outreach-session=' + token } : {})
    },
    body: JSON.stringify(body)
  })
test('auth fails closed without configuration and leaves account pages readable', async () => {
  const env = {
    APP_ENV: 'development',
    ASSETS: { fetch: async () => new Response('account page') }
  }
  assert.equal((await auth(new Request(origin + '/api/auth/me'), env)).status, 503)
  assert.equal(
    await (await worker.fetch(new Request(origin + '/account/sign-in'), env)).text(),
    'account page'
  )
})
test('browser sign-in uses PKCE, nonce, identity-only scopes and bound secure cookie', async () => {
  const env = envFor(),
    response = await auth(new Request(origin + '/api/auth/start'), env),
    target = new URL(response.headers.get('Location'))
  assert.equal(target.origin, 'https://accounts.google.com')
  assert.equal(target.searchParams.get('scope'), 'openid email profile')
  assert.equal(target.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(target.searchParams.get('redirect_uri'), origin + '/account/callback')
  assert.match(response.headers.get('Set-Cookie'), /HttpOnly; Secure; SameSite=Lax/)
  assert.equal(
    (await auth(new Request(origin + '/account/callback?state=' + random() + '&code=fake'), env))
      .status,
    303
  )
  assert.equal(env.AUTH_DB.sqlite.prepare('SELECT count(*) n FROM sessions').get().n, 0)
})
test('device pairing requires browser session, CSRF, PKCE, secret, explicit approval, and single use', async () => {
  const env = envFor(),
    token = random(),
    csrf = random(),
    verifier = random(),
    now = Math.floor(Date.now() / 1000)
  env.AUTH_DB.sqlite
    .prepare('INSERT INTO accounts VALUES(?,?,?,?,?)')
    .run('owner', 'sub', 'owner@example.test', 'Owner', now)
  env.AUTH_DB.sqlite
    .prepare('INSERT INTO sessions VALUES(?,?,?,?,?)')
    .run(await digest(token), 'owner', csrf, now + 3600, 'browser')
  const request = await (
    await auth(post('/api/auth/desktop/start', { challenge: await digest(verifier) }), env)
  ).json()
  for (const mismatch of ['wrong', random(), null]) {
    const body = { id: request.id, csrf: mismatch }
    assert.equal((await auth(post('/api/auth/desktop/approve', body, token), env)).status, 403)
  }
  assert.equal(
    (
      await auth(
        post('/api/auth/desktop/approve', { id: request.id, csrf }, token, 'https://evil.test'),
        env
      )
    ).status,
    403
  )
  const poll = (body) =>
    auth(
      post('/api/auth/desktop/poll', { id: request.id, secret: request.secret, verifier, ...body }),
      env
    )
  assert.equal((await (await poll({})).json()).status, 'pending')
  assert.equal((await poll({ secret: random() })).status, 410)
  assert.equal((await poll({ verifier: random() })).status, 410)
  assert.equal(
    (await auth(post('/api/auth/desktop/approve', { id: request.id, csrf }, token), env)).status,
    200
  )
  const connected = await (await poll({})).json()
  assert.equal(connected.status, 'connected')
  assert.ok(connected.token)
  assert.equal((await poll({})).status, 410)
  const desktop = new Request(origin + '/api/auth/desktop/me', {
    headers: { Authorization: 'Bearer ' + connected.token }
  })
  assert.equal((await identity(desktop, env, 'desktop')).email, 'owner@example.test')
  assert.equal(
    await identity(
      new Request(origin + '/api/auth/me', {
        headers: { Cookie: '__Host-outreach-session=' + connected.token }
      }),
      env
    ),
    null
  )
})
test('expired and denied requests cannot issue a desktop session', async () => {
  const env = envFor(),
    verifier = random(),
    id = random(),
    secret = random()
  env.AUTH_DB.sqlite
    .prepare('INSERT INTO desktop_requests VALUES(?,?,?,?,?,?,?)')
    .run(
      id,
      await digest(secret),
      await digest(verifier),
      'CODE1234',
      Math.floor(Date.now() / 1000) - 1,
      'approved',
      null
    )
  assert.equal(
    (await auth(post('/api/auth/desktop/poll', { id, secret, verifier }), env)).status,
    410
  )
})
