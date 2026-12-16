import test from 'node:test'
import assert from 'node:assert/strict'
import worker, { handle, validRelease } from '../worker/index.js'
const env = {
  APP_ENV: 'production',
  DOWNLOADS: { get: async () => null },
  ASSETS: { fetch: async (req) => new Response(new URL(req.url).pathname) }
}
test('legal routes are readable without JavaScript', async () => {
  for (const [path, asset] of [
    ['/privacy', '/privacy.html'],
    ['/terms/', '/terms.html']
  ])
    assert.equal(
      await (await handle(new Request('https://outreachmaxx.org' + path), env)).text(),
      asset
    )
})
test('missing builds are honestly unavailable', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }))
  assert.deepEqual(
    await (await handle(new Request('https://outreachmaxx.org/api/releases'), env)).json(),
    {}
  )
  assert.equal(
    (await handle(new Request('https://outreachmaxx.org/downloads/mac'), env)).status,
    404
  )
})
test('reject unsafe release object keys', () => {
  const r = { key: 'releases/v1/app.zip', size: 100, version: 'v1', sha256: 'a'.repeat(64) }
  assert.ok(validRelease(r))
  assert.ok(!validRelease({ ...r, key: 'releases/../private.zip' }))
  assert.ok(!validRelease({ ...r, key: 'private/user.zip' }))
})
test('security headers, no write methods and no indexing development', async () => {
  const response = await worker.fetch(
    new Request('https://outreachmaxx.org/', { method: 'POST' }),
    { ...env, APP_ENV: 'development' }
  )
  assert.equal(response.status, 405)
  assert.equal(response.headers.get('X-Robots-Tag'), 'noindex, nofollow')
  assert.match(response.headers.get('Content-Security-Policy'), /frame-ancestors 'none'/)
})
test('provider errors expose no credentials or diagnostic internals', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw Error('fixture outage')
  })
  const response = await worker.fetch(new Request('https://outreachmaxx.org/api/releases'), {
    ...env,
    DOWNLOADS: {
      get: () => {
        throw Error('secret')
      }
    }
  })
  assert.equal(response.status, 503)
  assert.ok(!(await response.text()).includes('secret'))
})

test('legacy website addresses resolve to same-origin pages without user-provided targets', async () => {
  for (const [from, to] of [
    ['/login', '/account/sign-in'],
    ['/sign-in', '/account/sign-in'],
    ['/releases', '/download'],
    ['/downloads/', '/download'],
    ['/privacy.html', '/privacy'],
    ['/index.html', '/']
  ]) {
    const r = await worker.fetch(
      new Request('https://outreachmaxx.org' + from + '?return=https://example.test'),
      env
    )
    assert.equal(r.status, 308)
    assert.equal(r.headers.get('location'), to)
    if (to.startsWith('/account')) {
      assert.equal(r.headers.get('referrer-policy'), 'no-referrer')
      assert.match(r.headers.get('cache-control'), /no-store/)
    }
  }
})

test('account shells and development assets cannot leak across page routes', async () => {
  for (const mode of ['production', 'development']) {
    const settings = { ...env, APP_ENV: mode }
    const prefix = mode === 'development' ? '/_dev' : ''
    const get = (path) => worker.fetch(new Request('https://outreachmaxx.org' + path), settings)
    for (const path of ['/desktop/authorize', '/desktop/connect', '/account/sign-in', '/account']) {
      const response = await get(path + '?error=signin')
      assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow')
      assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
      assert.match(response.headers.get('cache-control'), /no-store/)
      assert.equal(await response.text(), prefix + path + '.html')
    }
    for (const path of ['/_dev/index.html', '/account/unknown', '/not-found', '/404']) {
      const response = await get(path)
      assert.equal(response.status, 404)
      assert.equal(await response.text(), prefix + '/404.html')
      assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow')
    }
    const sitemap = await get('/sitemap.xml')
    assert.equal(sitemap.status, mode === 'production' ? 200 : 404)
    if (mode === 'development')
      assert.match(await (await get('/robots.txt')).text(), /Disallow: \//)
  }
})
test('only canonical HTTPS origins serve accounts, and the www alias never receives auth data', async () => {
  for (const [base, host, mode] of [
    ['http://outreachmaxx.org', 'https://outreachmaxx.org', 'production'],
    ['https://www.outreachmaxx.org', 'https://outreachmaxx.org', 'production'],
    ['http://www.outreachmaxx.org', 'https://outreachmaxx.org', 'production'],
    ['http://dev.outreachmaxx.org', 'https://dev.outreachmaxx.org', 'development']
  ]) {
    const read = (path, init) =>
      worker.fetch(new Request(base + path, init), { ...env, APP_ENV: mode })
    for (const [from, to] of [
      ['/', '/'],
      ['/releases', '/download'],
      ['/privacy/', '/privacy'],
      ['/login', '/account/sign-in#'],
      ['/desktop/authorize', '/desktop/authorize#']
    ]) {
      const response = await read(from + '?return=https://example.test')
      assert.equal(response.status, 308)
      assert.equal(response.headers.get('location'), host + to)
      assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
    }
    assert.equal(new URL((await read('//example.test/')).headers.get('location')).origin, host)
    for (const path of [
      '/account/callback?code=untrusted',
      '/api/auth/start',
      '/api/auth/session'
    ]) {
      const response = await read(path)
      assert.equal(response.status, 403)
      assert.equal(response.headers.has('location'), false)
    }
    assert.equal((await read('/login', { method: 'POST' })).status, 403)
  }
})

test('HTML refuses automatic script injection while preserving account cache isolation', async () => {
  const settings = {
    ...env,
    ASSETS: {
      fetch: async () =>
        new Response('page', {
          headers: {
            'Content-Type': 'text/html;charset=utf-8',
            'Cache-Control': 'public, max-age=0'
          }
        })
    }
  }
  for (const path of ['/', '/desktop/connect', '/account', '/missing']) {
    const response = await worker.fetch(new Request('https://outreachmaxx.org' + path), settings)
    const cache = response.headers.get('cache-control')
    assert.match(cache, /no-transform/)
    if (path === '/') assert.match(cache, /public/)
    else assert.match(cache, /no-store/)
    assert.match(response.headers.get('content-security-policy'), /script-src 'self';/)
  }
})
