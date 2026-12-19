import test from 'node:test'
import assert from 'node:assert/strict'
import { auth } from '../worker/auth.js'

test('Gmail exchange requires a desktop session, restricts redirects and returns only session fields', async (t) => {
  let allowed = false,
    calls = 0
  const db = {
    prepare(sql) {
      return {
        bind() {
          return this
        },
        async first() {
          return sql.startsWith('INSERT') ? { count: 1 } : allowed ? { account: 'fixture' } : null
        }
      }
    },
    async batch() {}
  }
  const env = {
    AUTH_DB: db,
    APP_ENV: 'production',
    GOOGLE_ACCOUNT_CLIENT_ID: 'fixture',
    GOOGLE_ACCOUNT_CLIENT_SECRET: 'fixture',
    GMAIL_DESKTOP_ID: 'app',
    GMAIL_DESKTOP_SECRET: 'server-only'
  }
  const send = (body) =>
    auth(
      new Request('https://outreachmaxx.org/api/auth/desktop/gmail', {
        method: 'POST',
        headers: {
          Origin: 'https://outreachmaxx.org',
          Authorization: 'Bearer ' + 'a'.repeat(43),
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
      }),
      env
    )
  const first = {
    client_id: 'app',
    grant_type: 'authorization_code',
    code: 'fixture',
    code_verifier: 'a'.repeat(64),
    redirect_uri: 'http://127.0.0.1:43901/callback'
  }
  const refresh = { client_id: 'app', grant_type: 'refresh_token', refresh_token: 'fixture' }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls++
    assert.equal(url, 'https://oauth2.googleapis.com/token')
    assert.equal(init.redirect, 'manual')
    assert.equal(init.body.get('client_secret'), 'server-only')
    assert.equal(init.body.has('extra'), false)
    assert.equal(init.headers.Authorization, undefined)
    if (calls === 3) return new Response('private provider error', { status: 302 })
    return Response.json({
      id_token: 'hidden',
      access_token: 'fixture',
      expires_in: 3600,
      client_secret: 'hidden'
    })
  })
  assert.equal((await send(first)).status, 401)
  allowed = true
  for (const invalid of [
    { ...first, client_id: 'wrong' },
    { ...first, code_verifier: '' },
    { ...first, redirect_uri: 'https://example.org' },
    { ...refresh, client_secret: 'custom' }
  ]) {
    assert.equal((await send(invalid)).status, 400)
  }
  assert.equal(calls, 0)
  for (const body of [first, refresh]) {
    const r = await send({ ...body, extra: 'ignore' })
    assert.match(r.headers.get('cache-control'), /no-store/)
    assert.deepEqual(await r.json(), { access_token: 'fixture', expires_in: 3600 })
  }
  const r = await send(refresh)
  assert.equal(r.status, 400)
  assert.doesNotMatch(await r.text(), /private provider error/)
})
