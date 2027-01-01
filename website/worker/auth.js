import { gmailExchange } from './gmail.js'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { origins } from '../shared/site.js'
const jwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))
const encoder = new TextEncoder()
export const random = () =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
// Display-only comparison code. Avoid confusing O/0, I/1 and punctuation
// that looks like the separator. The desktop secret and verifier stay independent.
function pairingCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => alphabet[b & 31]).join('')
}
export async function digest(value) {
  return btoa(
    String.fromCharCode(
      ...new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)))
    )
  )
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}
const now = () => Math.floor(Date.now() / 1000)
const json = (data, status = 200, headers = {}) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } })
const cookie = (name, value, age) =>
  `${name}=${value}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${age}`
const readCookie = (request, name) =>
  (request.headers.get('Cookie') || '')
    .split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith(name + '='))
    ?.slice(name.length + 1)
const valid = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v)
// State, nonce, CSRF and PKCE proofs use the same fixed-length base64url encoding.
function matchesProof(received, expected, suffix = '') {
  if (!valid(expected) || typeof received !== 'string' || received.length !== 43 + suffix.length)
    return false
  const left = encoder.encode(received)
  const right = encoder.encode(expected + suffix)
  return left.length === right.length && crypto.subtle.timingSafeEqual(left, right)
}
export async function identity(request, env, kind = 'browser') {
  const token =
    kind === 'browser'
      ? readCookie(request, '__Host-outreach-session')
      : request.headers.get('Authorization')?.replace(/^Bearer /, '')
  if (!valid(token)) return null
  return env.AUTH_DB.prepare(
    'SELECT sessions.*, accounts.email, accounts.name FROM sessions JOIN accounts ON accounts.id=sessions.account WHERE hash=? AND expires>? AND kind=?'
  )
    .bind(await digest(token), now(), kind)
    .first()
}
async function session(env, account, kind) {
  const token = random(),
    csrf = random(),
    expires = now() + (kind === 'browser' ? 86400 * 7 : 86400 * 30)
  await env.AUTH_DB.prepare(
    'INSERT INTO sessions(hash,account,csrf,expires,kind) VALUES(?,?,?,?,?)'
  )
    .bind(await digest(token), account, csrf, expires, kind)
    .run()
  return { token, csrf, expires }
}
// Browser navigations return to a fixed, branded page even if storage or
// configuration is unavailable. API clients continue to receive JSON statuses.
export function authError(request, reason = 'unavailable') {
  if (request.method !== 'GET') return null
  const url = new URL(request.url)
  const start = url.pathname === '/api/auth/start'
  if (!start && url.pathname !== '/account/callback') return null
  const state = url.searchParams.get('state')
  const desktop = start
    ? url.searchParams.get('flow') === 'desktop'
    : matchesProof(readCookie(request, '__Host-outreach-oauth'), state, '.desktop')
  const path = desktop ? '/desktop/authorize' : '/account/sign-in'
  return new Response(null, {
    status: 303,
    headers: {
      Location: path + '?error=' + reason,
      'Cache-Control': 'no-store',
      'Set-Cookie': cookie('__Host-outreach-oauth', '', 0)
    }
  })
}
export async function auth(request, env) {
  const url = new URL(request.url),
    path = url.pathname
  if (!path.startsWith('/api/auth/') && path !== '/account/callback') return null
  if (!env.AUTH_DB || !env.GOOGLE_ACCOUNT_CLIENT_ID || !env.GOOGLE_ACCOUNT_CLIENT_SECRET) {
    const page = authError(request)
    if (page) return page
    return json(
      { error: 'Account sign-in is not configured yet. Your local workspace is available.' },
      503
    )
  }
  // Each environment has its own origin, database and OAuth registration.
  const origin = origins[env.APP_ENV]
  if (url.origin !== origin) return json({ error: 'Invalid origin' }, 403)
  if (!['GET', 'POST'].includes(request.method)) return json({ error: 'Method not allowed' }, 405)
  if (
    request.method === 'POST' &&
    (request.headers.get('Origin') !== origin ||
      request.headers.get('Content-Type')?.split(';')[0] !== 'application/json')
  )
    return json({ error: 'Invalid request' }, 403)
  if (Number(request.headers.get('Content-Length')) > 4096)
    return json({ error: 'Request too large' }, 413)
  // Atomic, bounded rate limit. Store only a per-minute hash of the edge-supplied IP.
  if (!['/api/auth/me', '/api/auth/session'].includes(path)) {
    const key = await digest(
      (request.headers.get('CF-Connecting-IP') || 'unknown') + ':' + Math.floor(now() / 60)
    )
    const limit = await env.AUTH_DB.prepare(
      'INSERT INTO auth_limits(key,count,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count'
    )
      .bind(key, now() + 120)
      .first()
    if (limit.count > 60)
      return (
        authError(request, 'limited') || json({ error: 'Please wait a minute and try again.' }, 429)
      )
    await env.AUTH_DB.batch(
      ['auth_limits', 'oauth_requests', 'desktop_requests', 'sessions'].map((table) =>
        env.AUTH_DB.prepare(`DELETE FROM ${table} WHERE expires<?`).bind(now())
      )
    )
  }
  if (path === '/api/auth/start' && request.method === 'GET') {
    // The cookie records a fixed destination only. No caller-provided return URL,
    // provider URL, or desktop request identifier travels through Google.
    const desktop = url.searchParams.get('flow') === 'desktop'
    const state = random(),
      nonce = random(),
      verifier = random()
    await env.AUTH_DB.prepare('INSERT INTO oauth_requests VALUES(?,?,?,?)')
      .bind(await digest(state), nonce, verifier, now() + 300)
      .run()
    const target = new URL('https://accounts.google.com/o/oauth2/v2/auth')
    for (const [k, v] of Object.entries({
      client_id: env.GOOGLE_ACCOUNT_CLIENT_ID,
      redirect_uri: origin + '/account/callback',
      response_type: 'code',
      scope: 'openid email profile',
      state,
      nonce,
      code_challenge: await digest(verifier),
      code_challenge_method: 'S256',
      prompt: 'select_account'
    }))
      target.searchParams.set(k, v)
    return new Response(null, {
      status: 302,
      headers: {
        Location: target.href,
        'Set-Cookie': cookie('__Host-outreach-oauth', state + (desktop ? '.desktop' : ''), 300),
        'Cache-Control': 'no-store'
      }
    })
  }
  if (path === '/account/callback' && request.method === 'GET') {
    const state = url.searchParams.get('state'),
      bound = readCookie(request, '__Host-outreach-oauth')
    const desktop = matchesProof(bound, state, '.desktop')
    const returnPath = desktop ? '/desktop/authorize' : '/account/sign-in'
    let stage = 'state'
    const fail = (reason = stage) => {
      if (reason !== 'cancelled') console.warn('auth-callback-failure:' + reason)
      return new Response(null, {
        status: 303,
        headers: {
          Location: returnPath + (reason === 'cancelled' ? '?error=cancelled' : '?error=signin'),
          'Cache-Control': 'no-store',
          'Set-Cookie': cookie('__Host-outreach-oauth', '', 0)
        }
      })
    }
    if (
      !valid(state) ||
      (!desktop && !matchesProof(bound, state)) ||
      url.searchParams.getAll('state').length !== 1
    )
      return fail()
    stage = 'pending-request'
    const pending = await env.AUTH_DB.prepare(
      'DELETE FROM oauth_requests WHERE hash=? AND expires>? RETURNING *'
    )
      .bind(await digest(state), now())
      .first()
    if (
      pending &&
      url.searchParams.get('error') === 'access_denied' &&
      !url.searchParams.has('code')
    )
      return fail('cancelled')
    if (
      !pending ||
      url.searchParams.has('error') ||
      !url.searchParams.get('code') ||
      url.searchParams.getAll('code').length !== 1
    )
      return fail()
    try {
      stage = 'token-exchange'
      const response = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: env.GOOGLE_ACCOUNT_CLIENT_ID,
          client_secret: env.GOOGLE_ACCOUNT_CLIENT_SECRET,
          code: url.searchParams.get('code'),
          code_verifier: pending.verifier,
          grant_type: 'authorization_code',
          redirect_uri: origin + '/account/callback'
        }),
        // Workers supports manual/follow; refuse 3xx below without forwarding credentials.
        redirect: 'manual',
        signal: AbortSignal.timeout(12000)
      })
      if (!response.ok) return fail('token-exchange-' + response.status)
      stage = 'identity-verification'
      const tokens = await response.json()
      const { payload: p } = await jwtVerify(tokens.id_token, jwks, {
        issuer: ['https://accounts.google.com', 'accounts.google.com'],
        audience: env.GOOGLE_ACCOUNT_CLIENT_ID,
        algorithms: ['RS256'],
        requiredClaims: ['exp', 'iat', 'sub'],
        maxTokenAge: '10m'
      })
      stage = 'identity-claims'
      if (
        !matchesProof(p.nonce, pending.nonce) ||
        p.email_verified !== true ||
        typeof p.sub !== 'string' ||
        !p.sub ||
        typeof p.email !== 'string' ||
        !p.email ||
        p.email.length > 320
      )
        return fail()
      stage = 'account-storage'
      const id = random()
      await env.AUTH_DB.prepare(
        'INSERT INTO accounts VALUES(?,?,?,?,?) ON CONFLICT(subject) DO UPDATE SET email=excluded.email,name=excluded.name'
      )
        .bind(
          id,
          p.sub,
          p.email.slice(0, 320),
          typeof p.name === 'string' ? p.name.slice(0, 160) : '',
          now()
        )
        .run()
      const account = await env.AUTH_DB.prepare('SELECT id FROM accounts WHERE subject=?')
        .bind(p.sub)
        .first()
      stage = 'session-storage'
      const saved = await session(env, account.id, 'browser')
      const oldToken = readCookie(request, '__Host-outreach-session')
      if (valid(oldToken)) {
        await env.AUTH_DB.prepare("DELETE FROM sessions WHERE hash=? AND kind='browser'")
          .bind(await digest(oldToken))
          .run()
      }
      const headers = new Headers({
        Location: desktop ? '/desktop/authorize' : '/account',
        'Cache-Control': 'no-store'
      })
      headers.append('Set-Cookie', cookie('__Host-outreach-session', saved.token, 86400 * 7))
      headers.append('Set-Cookie', cookie('__Host-outreach-oauth', '', 0))
      return new Response(null, { status: 303, headers })
    } catch (error) {
      const category =
        typeof error?.code === 'string' && /^[A-Z_]+$/.test(error.code)
          ? error.code
          : error instanceof Error
            ? error.name
            : 'Unknown'
      return fail(stage + ':' + category)
    }
  }
  if ((path === '/api/auth/me' || path === '/api/auth/session') && request.method === 'GET') {
    const user = await identity(request, env)
    if (!user && path === '/api/auth/session') return json({ account: null })
    return user
      ? json({ account: { name: user.name, email: user.email }, csrf: user.csrf })
      : json({ error: 'Sign in to continue.' }, 401)
  }
  if (path === '/api/auth/desktop/me' && request.method === 'GET') {
    const user = await identity(request, env, 'desktop')
    return user
      ? json({ account: { name: user.name, email: user.email }, expires: user.expires })
      : json({ error: 'Sign in again.' }, 401)
  }
  if (request.method !== 'POST') return json({ error: 'Not found' }, 404)
  let body
  try {
    const raw = await request.text()
    if (raw.length > 4096) return json({ error: 'Request too large' }, 413)
    body = JSON.parse(raw)
  } catch {
    return json({ error: 'Invalid request' }, 400)
  }
  if (!body || typeof body !== 'object') return json({ error: 'Invalid request' }, 400)
  if (path === '/api/auth/desktop/gmail') {
    if (url.search || request.headers.has('Cookie') || !await identity(request, env, 'desktop'))
      return json({error:'Sign in to OutreachMaxx.'},401)
    return gmailExchange(body, env)
  }
  if (path === '/api/auth/desktop/start') {
    if (!valid(body.challenge)) return json({ error: 'Invalid request' }, 400)
    const id = random(),
      secret = random(),
      code = pairingCode()
    await env.AUTH_DB.prepare(
      'INSERT INTO desktop_requests(id,secret_hash,challenge,code,expires) VALUES(?,?,?,?,?)'
    )
      .bind(id, await digest(secret), body.challenge, code, now() + 300)
      .run()
    return json({ id, secret, code, expiresIn: 300, interval: 3 })
  }
  if (path === '/api/auth/desktop/cancel') {
    if (!valid(body.id) || !valid(body.secret) || !valid(body.verifier))
      return json({ error: 'Invalid request' }, 400)
    // The public request ID alone cannot cancel a device. Also withdraw an
    // approval that the app hasn't collected yet. A consumed session is separate.
    const removed = await env.AUTH_DB.prepare(
      'DELETE FROM desktop_requests WHERE id=? AND secret_hash=? AND challenge=? RETURNING id'
    )
      .bind(body.id, await digest(body.secret), await digest(body.verifier))
      .first()
    return removed ? json({ ok: true }) : json({ error: 'This request has ended.' }, 410)
  }
  if (path === '/api/auth/desktop/poll') {
    if (!valid(body.id) || !valid(body.secret) || !valid(body.verifier))
      return json({ error: 'Invalid request' }, 400)
    const row = await env.AUTH_DB.prepare(
      'SELECT * FROM desktop_requests WHERE id=? AND secret_hash=? AND expires>?'
    )
      .bind(body.id, await digest(body.secret), now())
      .first()
    if (!row || !matchesProof(await digest(body.verifier), row.challenge))
      return json({ error: 'This request expired. Start again from the app.' }, 410)
    if (row.status === 'denied') return json({ status: 'denied' })
    if (row.status !== 'approved') return json({ status: 'pending' })
    // Only one concurrent poll may consume this approval.
    const consumed = await env.AUTH_DB.prepare(
      "DELETE FROM desktop_requests WHERE id=? AND status='approved' RETURNING account"
    )
      .bind(body.id)
      .first()
    if (!consumed) return json({ error: 'Request already used' }, 410)
    const saved = await session(env, consumed.account, 'desktop')
    return json({ status: 'connected', token: saved.token, expires: saved.expires })
  }
  if (path === '/api/auth/desktop/logout') {
    const desktopUser = await identity(request, env, 'desktop')
    if (!desktopUser) return json({ error: 'Sign in again.' }, 401)
    await env.AUTH_DB.prepare('DELETE FROM sessions WHERE hash=?').bind(desktopUser.hash).run()
    return json({ ok: true })
  }
  // A fresh browser can check whether a link is still usable before signing in.
  // The confirmation code and every approval require the authenticated session.
  if (path === '/api/auth/desktop/pending') {
    if (!valid(body.id)) return json({ error: 'Invalid request' }, 400)
    const row = await env.AUTH_DB.prepare(
      "SELECT expires FROM desktop_requests WHERE id=? AND expires>? AND status='pending'"
    )
      .bind(body.id, now())
      .first()
    return row
      ? json({ expiresIn: row.expires - now() })
      : json({ error: 'This request has ended.' }, 410)
  }
  const user = await identity(request, env)
  if (!user || !matchesProof(body.csrf, user.csrf)) return json({ error: 'Sign in again.' }, 403)
  if (path === '/api/auth/logout') {
    await env.AUTH_DB.prepare('DELETE FROM sessions WHERE hash=?').bind(user.hash).run()
    return json({ ok: true }, 200, { 'Set-Cookie': cookie('__Host-outreach-session', '', 0) })
  }
  if (path === '/api/auth/desktop/inspect') {
    if (!valid(body.id)) return json({ error: 'Invalid request' }, 400)
    const row = await env.AUTH_DB.prepare(
      "SELECT code,status,expires FROM desktop_requests WHERE id=? AND expires>? AND status='pending'"
    )
      .bind(body.id, now())
      .first()
    return row
      ? json({ code: row.code, status: row.status, expiresIn: row.expires - now() })
      : json({ error: 'This request expired or has ended.' }, 410)
  }
  if (path === '/api/auth/desktop/approve' || path === '/api/auth/desktop/deny') {
    if (!valid(body.id)) return json({ error: 'Invalid request' }, 400)
    const row = await env.AUTH_DB.prepare(
      "UPDATE desktop_requests SET status=?,account=? WHERE id=? AND expires>? AND status='pending' RETURNING id"
    )
      .bind(path.endsWith('/approve') ? 'approved' : 'denied', user.account, body.id, now())
      .first()
    return row ? json({ ok: true }) : json({ error: 'This request expired or has ended.' }, 410)
  }
  return json({ error: 'Not found' }, 404)
}
