import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'

test('OAuth token requests use an edge-supported mode and refuse redirects', async () => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), contents: `
      import { auth } from './worker/auth.js'
      let constructed = false, mode
      globalThis.fetch = async (url, init) => {
        const outbound = new Request(url, init)
        constructed = true; mode = outbound.redirect
        return new Response(null, { status: 302, headers: { Location: 'https://untrusted.example/token' } })
      }
      const pending = { nonce: 'fixture-nonce', verifier: 'V'.repeat(43) }
      const db = {
        prepare(sql) { return { bind() { return this }, async first() { return sql.startsWith('INSERT INTO auth_limits') ? { count: 1 } : sql.startsWith('DELETE FROM oauth_requests') ? pending : null }, async run() {} } },
        async batch() { return [] }
      }
      export default { async fetch() {
        const state = 'S'.repeat(43)
        const response = await auth(new Request('https://dev.outreachmaxx.org/account/callback?state=' + state + '&code=fixture', { headers: { Cookie: '__Host-outreach-oauth=' + state } }), { AUTH_DB: db, APP_ENV: 'development', GOOGLE_ACCOUNT_CLIENT_ID: 'fixture-client', GOOGLE_ACCOUNT_CLIENT_SECRET: 'fixture-secret' })
        return Response.json({ constructed, mode, status: response.status, destination: response.headers.get('Location') })
      } }
    ` },
    bundle: true, platform: 'browser', format: 'esm', write: false
  })
  const runtime = new Miniflare({ logRequests: false, workers: [{ config: {
    name: 'auth-runtime-test', compatibilityDate: '2026-11-13',
    manifest: { mainModule: 'index.js', modules: { 'index.js': { type: 'esm', contents: bundle.outputFiles[0].text } } }
  } }] })
  try {
    const result = await (await runtime.dispatchFetch('http://localhost/')).json()
    assert.equal(result.constructed, true, 'token request must be constructible inside workerd')
    assert.equal(result.mode, 'manual')
    assert.equal(result.status, 303)
    assert.equal(result.destination, '/account/sign-in?error=signin')
  } finally { await runtime.dispose() }
})
