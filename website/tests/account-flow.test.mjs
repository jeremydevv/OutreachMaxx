import test from 'node:test'
import assert from 'node:assert/strict'
import { localWorker, callbackURL } from './fixtures/account-worker.mjs'
import { random, digest } from '../worker/auth.js'
import { origins } from '../shared/site.js'

async function initialize(t, environment) {
  const api = await localWorker(environment)
  t.after(api.close)
  return api
}
const cookie = (response, key) =>
  response.headers
    .getSetCookie()
    .find((c) => c.startsWith('__Host-outreach-' + key + '='))
    ?.split(';')[0]
async function signIn(api, { desktop = false, mode = 'success' } = {}) {
  const start = await api.send(
    '/api/auth/start?flow=' + (desktop ? 'desktop' : 'other') + '&next=https://example.test'
  )
  assert.equal(start.status, 302)
  const url = new URL(start.headers.get('location'))
  assert.equal(url.origin, 'https://accounts.google.com')
  assert.equal(url.searchParams.get('redirect_uri'), api.origin + '/account/callback')
  assert.equal(url.searchParams.get('scope'), 'openid email profile')
  assert.equal(url.searchParams.has('next'), false)
  const callback = callbackURL(url, mode)
  const call = () => api.send(callback, { headers: { Cookie: cookie(start, 'oauth') } })
  const result = await call()
  assert.equal(result.status, 303)
  assert.match(result.headers.get('cache-control'), /no-store/)
  return { result, replay: call }
}
test('a verified browser can approve exactly one desktop, poll with proof, and log out independently', async (t) => {
  const api = await initialize(t)
  const verifier = random()
  const { id, code, secret } = await (
    await api.post('desktop/start', { challenge: await digest(verifier) })
  ).json()
  assert.match(code, /^[A-HJ-NP-Z2-9]{8}$/)
  const anonymous = await (await api.post('desktop/pending', { id })).json()
  assert.deepEqual(Object.keys(anonymous), ['expiresIn'])
  assert.ok(anonymous.expiresIn <= 300 && anonymous.expiresIn > 0)
  assert.equal((await api.post('desktop/inspect', { id })).status, 403)
  const { result, replay } = await signIn(api, { desktop: true })
  assert.equal(result.headers.get('location'), '/desktop/authorize')
  const headers = { Cookie: cookie(result, 'session') }
  assert.ok(headers.Cookie)
  assert.equal((await replay()).headers.get('location'), '/desktop/authorize?error=signin')
  const me = await (await api.send('/api/auth/session', { headers })).json()
  assert.equal(me.account.email, 'jordan@example.test')
  const payload = { id, csrf: me.csrf }
  assert.equal((await (await api.post('desktop/inspect', payload, headers)).json()).code, code)
  assert.equal((await api.post('desktop/approve', payload, headers)).status, 200)
  assert.equal((await api.post('desktop/approve', payload, headers)).status, 410)
  assert.equal((await api.post('desktop/pending', { id })).status, 410)
  const { token, status } = await (await api.post('desktop/poll', { id, verifier, secret })).json()
  assert.equal(status, 'connected')
  assert.equal((await api.post('desktop/poll', { id, verifier, secret })).status, 410)
  assert.equal((await api.post('logout', { csrf: me.csrf }, headers)).status, 200)
  assert.deepEqual(await (await api.send('/api/auth/session', { headers })).json(), {
    account: null
  })
  const desktop = { Authorization: 'Bearer ' + token }
  assert.equal((await api.send('/api/auth/desktop/me', { headers: desktop })).status, 200)
  assert.equal((await api.post('desktop/logout', {}, desktop)).status, 200)
  assert.equal((await api.send('/api/auth/desktop/me', { headers: desktop })).status, 401)
})
test('cancelling in the desktop invalidates a waiting or approved link only with both proofs', async (t) => {
  const api = await initialize(t)
  const { result } = await signIn(api)
  const headers = { Cookie: cookie(result, 'session') }
  const { csrf } = await (await api.send('/api/auth/session', { headers })).json()
  for (const approved of [false, true]) {
    const verifier = random()
    const { id, secret } = await (
      await api.post('desktop/start', { challenge: await digest(verifier) })
    ).json()
    assert.equal((await api.post('desktop/cancel', { id })).status, 400)
    assert.equal((await api.post('desktop/cancel', { id, secret, verifier: random() })).status, 410)
    assert.equal((await api.post('desktop/cancel', { id, secret: random(), verifier })).status, 410)
    assert.equal((await api.post('desktop/pending', { id })).status, 200)
    if (approved)
      assert.equal((await api.post('desktop/approve', { id, csrf }, headers)).status, 200)
    assert.equal((await api.post('desktop/cancel', { id, secret, verifier })).status, 200)
    assert.equal((await api.post('desktop/pending', { id })).status, 410)
    assert.equal((await api.post('desktop/approve', { id, csrf }, headers)).status, 410)
    assert.equal((await api.post('desktop/poll', { id, secret, verifier })).status, 410)
  }
  assert.equal(
    (await api.db.prepare("SELECT COUNT(*) n FROM sessions WHERE kind='desktop'").first()).n,
    0
  )
})
test('production stays on its domain, denies cleanly and accepts no redirect or hostname override', async (t) => {
  const api = await initialize(t, 'production')
  assert.equal((await api.send(origins.development + '/api/auth/start')).status, 403)
  const { result } = await signIn(api)
  assert.equal(result.headers.get('location'), '/account')
  const headers = { Cookie: cookie(result, 'session') }
  const { csrf } = await (await api.send('/api/auth/session', { headers })).json()
  const verifier = random()
  const { id, secret } = await (
    await api.post('desktop/start', { challenge: await digest(verifier) })
  ).json()
  assert.equal((await api.post('desktop/deny', { id, csrf }, headers)).status, 200)
  assert.equal((await api.post('desktop/approve', { id, csrf }, headers)).status, 410)
  assert.deepEqual(await (await api.post('desktop/poll', { id, secret, verifier })).json(), {
    status: 'denied'
  })
  assert.equal((await api.post('desktop/inspect', { id, csrf }, headers)).status, 410)
})
test('cancellation, mismatched identities and unverified mail cannot create a session', async (t) => {
  const api = await initialize(t)
  for (const mode of ['cancel', 'wrong-nonce', 'wrong-audience', 'unverified']) {
    const { result } = await signIn(api, { desktop: true, mode })
    assert.equal(
      result.headers.get('location'),
      '/desktop/authorize?error=' + (mode === 'cancel' ? 'cancelled' : 'signin')
    )
    assert.equal(cookie(result, 'session'), undefined)
  }
  const { result } = await signIn(api, { mode: 'cancel' })
  assert.equal(result.headers.get('location'), '/account/sign-in?error=cancelled')
  const count = await api.db.prepare('SELECT COUNT(*) n FROM sessions').first()
  assert.equal(count.n, 0)
})
