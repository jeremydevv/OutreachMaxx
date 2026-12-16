// Runs only in Miniflare. Synthesize the external endpoints, never a browser
// session. The real Worker still has to verify the signature, nonce and PKCE.
import { SignJWT, generateKeyPair, exportJWK } from 'jose'
import worker from '../../worker/index.js'
import { digest } from '../../worker/auth.js'

let keys
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init)
  const url = new URL(request.url)
  if (url.origin === 'https://api.github.com') {
    if (!url.pathname.startsWith('/repos/jeremydevv/OutreachMaxx') || request.headers.has('Authorization'))
      throw Error('Unexpected repository request')
    if (!url.pathname.endsWith('/releases')) return Response.json({stargazers_count: 12})
    return Response.json([{
      tag_name: 'v1.0.1-rc.1', draft: false, prerelease: true,
      published_at:'2026-01-01T00:00:00Z',
      assets: ['mac-arm64.dmg','win-x64.exe','linux-x64.AppImage'].map(suffix=>({
        name: 'OutreachMaxx-1.0.1-rc.1-' + suffix, state:'uploaded', size: 110023588, digest: 'sha256:' + 'a'.repeat(64)
      }))
    }])
  }
  if (url.href === 'https://www.googleapis.com/oauth2/v3/certs' && keys) {
    const key = await exportJWK(keys.publicKey)
    return Response.json({ keys: [{ ...key, kid: 'local', use: 'sig', alg: 'RS256' }] })
  }
  if (url.href !== 'https://oauth2.googleapis.com/token') throw Error('Unexpected upstream')
  const form = new URLSearchParams(await request.text())
  const [nonce, challenge, mode] = form.get('code').split('.')
  if (
    request.method !== 'POST' ||
    request.redirect !== 'manual' ||
    form.get('client_id') !== 'fixture' ||
    form.get('client_secret') !== 'fixture' ||
    form.get('grant_type') !== 'authorization_code' ||
    (await digest(form.get('code_verifier'))) !== challenge
  )
    return new Response(null, { status: 400 })
  keys ??= await generateKeyPair('RS256', { extractable: true })
  const id_token = await new SignJWT({
    nonce: mode === 'wrong-nonce' ? 'unrelated' : nonce,
    email_verified: mode !== 'unverified',
    email: 'jordan@example.test',
    name: 'Jordan Reed'
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'local' })
    .setSubject('fixture-user')
    .setIssuer('https://accounts.google.com')
    .setAudience(mode === 'wrong-audience' ? 'another-client' : 'fixture')
    .setIssuedAt()
    .setExpirationTime('1m')
    .sign(keys.privateKey)
  return Response.json({ id_token })
}

export default {
  fetch(request, env) {
    return worker.fetch(request, {
      ...env,
      ASSETS: {
        fetch(req) {
          return new Response(null, { headers: { 'x-test-file': new URL(req.url).pathname } })
        }
      }
    })
  }
}
