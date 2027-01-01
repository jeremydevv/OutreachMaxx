import { build } from 'esbuild'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'

async function harness(t, development = false) {
  const key = randomUUID()
  const control = (globalThis[key] = {
    isPackaged: true,
    name: 'OutreachMaxx',
    credentials: { hostId: 'urn:uuid:' + randomUUID() }
  })
  t.after(() => {
    delete globalThis[key]
  })
  const result = await build({
    stdin: {
      contents:
        "export * from './src/main/browser-handoff'; export * from './src/main/chatgpt-auth'; export * from './src/main/account-auth'; export * from './src/main/openrouter-auth'",
      resolveDir: process.cwd()
    },
    format: 'cjs',
    platform: 'node',
    external: ['jose'],
    bundle: true,
    write: false,
    define: { __OUTREACH_DEVELOPMENT__: String(development) },
    plugins: [
      {
        name: 'local-account-test',
        setup(b) {
          b.onResolve({ filter: /^(electron|\.\/credentials)$/ }, (a) => ({
            path: a.path,
            namespace: 'local'
          }))
          b.onLoad({ filter: /.*/, namespace: 'local' }, () => ({
            contents:
              'const test=globalThis[' +
              JSON.stringify(key) +
              '];' +
              'export const app={get isPackaged(){return test.isPackaged},getName:()=>test.name};' +
              'export const shell={openExternal:async url=>{test.url=url;if(test.noBrowser)throw Error("Failed to open "+url);if(test.waitForLaunch)await test.waitForLaunch()}};' +
              'export const readCredentials=async()=>test.credentials;' +
              'export const updateCredentials=async mutate=>{if(!test.save)throw Error("Unexpected credential write");return test.save(mutate)}'
          }))
        }
      }
    ]
  })
  const module = { exports: {} }
  new Function('module', 'require', result.outputFiles[0].text)(module, (id) => {
    const loaded = createRequire(import.meta.url)(id)
    return id === 'jose'
      ? { ...loaded, createRemoteJWKSet: () => async () => control.publicKey }
      : loaded
  })
  return { control, ...module.exports }
}

test('account origin separates installed builds from source, previews and development packages', async (t) => {
  const { control, accountOrigin } = await harness(t)
  assert.equal(accountOrigin(), 'https://outreachmaxx.org')
  control.isPackaged = false
  assert.equal(accountOrigin(), 'https://dev.outreachmaxx.org')
  control.isPackaged = true
  for (const name of ['OutreachMaxx Dev', 'OutreachMaxx (Local)', 'OutreachMaxx Preview']) {
    control.name = name
    assert.equal(accountOrigin(), 'https://dev.outreachmaxx.org')
  }
  assert.equal((await harness(t, true)).accountOrigin(), 'https://dev.outreachmaxx.org')
})

test('a local cancellation withdraws the browser request with the original proofs', async (t) => {
  const { AccountAuth, control } = await harness(t, true)
  const calls = []
  const authorization = new AccountAuth({ isDestroyed: () => true })
  t.after(() => authorization.cancel())
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input)
    assert.equal(url.origin, 'https://dev.outreachmaxx.org')
    assert.equal(init.headers.Origin, url.origin)
    calls.push([url.pathname, JSON.parse(init.body)])
    if (url.pathname.endsWith('/start'))
      return Response.json({ id: 'R'.repeat(43), secret: 'S'.repeat(43), code: 'ABCD2345' })
    assert.equal(init.signal.aborted, false)
    return Response.json({ ok: true })
  })
  assert.deepEqual(await authorization.start(), { ok: true, code: 'ABCD2345' })
  const launched = new URL(control.url)
  assert.equal(launched.pathname, '/desktop/authorize')
  assert.equal(launched.search, '')
  assert.equal(launched.hash, '#request=' + 'R'.repeat(43))
  authorization.cancel()
  authorization.cancel()
  assert.equal(calls.length, 2)
  assert.equal(calls[1][0], '/api/auth/desktop/cancel')
  assert.equal(calls[1][1].id, 'R'.repeat(43))
  assert.equal(calls[1][1].secret, 'S'.repeat(43))
  assert.equal(
    createHash('sha256').update(calls[1][1].verifier).digest('base64url'),
    calls[0][1].challenge
  )
})

test('desktop sign-in shows safe recovery instructions and never echoes browser launch details', async (t) => {
  const { AccountAuth, control } = await harness(t, true)
  const authorization = new AccountAuth({ isDestroyed: () => true })
  t.after(() => authorization.cancel())
  let status = 429,
    withdrawn = 0
  control.noBrowser = true
  t.mock.method(globalThis, 'fetch', async (input) => {
    if (input.endsWith('/cancel')) {
      withdrawn++
      return Response.json({ ok: true })
    }
    if (!status) throw Error('OS detail with a sensitive path')
    return Response.json(
      { id: 'R'.repeat(43), secret: 'S'.repeat(43), code: 'ABCD2345' },
      { status }
    )
  })
  for (const [code, text] of [
    [429, /Wait a minute/],
    [503, /continue locally/],
    [410, /has ended/],
    [0, /Check your connection/],
    [200, /default browser/]
  ]) {
    status = code
    const result = await authorization.start()
    assert.equal(result.ok, false)
    assert.match(result.message, text)
    assert.doesNotMatch(result.message, /https?:|request=|RRRRR|SSSSS|sensitive path/)
  }
  assert.equal(withdrawn, 1)
})

test('choosing local mode can interrupt a browser launch', async (t) => {
  const { AccountAuth, control } = await harness(t, true)
  const authorization = new AccountAuth({ isDestroyed: () => true })
  const opening = Promise.withResolvers(),
    finish = Promise.withResolvers()
  control.waitForLaunch = async () => {
    opening.resolve()
    await finish.promise
  }
  t.after(() => {
    finish.resolve()
    authorization.cancel()
  })
  const paths = []
  t.mock.method(globalThis, 'fetch', async (input) => {
    paths.push(new URL(input).pathname.split('/').pop())
    return Response.json({ id: 'R'.repeat(43), secret: 'S'.repeat(43), code: 'ABCD2345' })
  })
  const result = authorization.start()
  await opening.promise
  authorization.cancel()
  finish.resolve()
  assert.deepEqual(await result, { ok: false, message: 'Sign-in cancelled.' })
  assert.deepEqual(paths, ['start', 'cancel'])
})

test('an interrupted or unsuccessful account save revokes only the new desktop session', async (t) => {
  const { AccountAuth, control } = await harness(t, true)
  const events = [],
    revoked = []
  const authorization = new AccountAuth({
    isDestroyed: () => false,
    webContents: { send: (_channel, data) => events.push(data) }
  })
  t.after(() => authorization.cancel())
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    if (input.endsWith('/start'))
      return Response.json({ id: 'R'.repeat(43), secret: 'S'.repeat(43), code: 'ABCD2345' })
    if (input.endsWith('/poll'))
      return Response.json({
        status: 'connected',
        token: 'T'.repeat(43),
        expires: Date.now() / 1000 + 30
      })
    if (input.endsWith('/logout')) revoked.push(init.headers.Authorization)
    return Response.json({ ok: true })
  })
  const old = {
    token: 'O'.repeat(43),
    expires: Date.now() / 1000 + 30,
    origin: 'https://dev.outreachmaxx.org'
  }
  for (const outcome of ['cancel', 'supersede', 'fail']) {
    let record = { account: old }
    control.save = async (mutate) => {
      const next = { ...record }
      const result = mutate(next)
      if (outcome === 'fail') throw Error('private file path')
      record = next
      if (record.account?.token === 'T'.repeat(43)) {
        authorization.cancel()
        if (outcome === 'supersede') record = { account: { ...old, token: 'N'.repeat(43) } }
      }
      return result
    }
    assert.ok((await authorization.start()).ok)
    t.mock.timers.tick(3000)
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(record.account.token, outcome === 'supersede' ? 'N'.repeat(43) : old.token)
  }
  assert.deepEqual(revoked, Array(3).fill('Bearer ' + 'T'.repeat(43)))
  assert.equal(events.length, 1)
  assert.equal(events[0].type, 'error')
  assert.match(events[0].message, /secure storage/)
  assert.doesNotMatch(events[0].message, /private file path/)
})

test('ChatGPT reconnect strips saved identity hints and accepts only its own callback', async (t) => {
  const { ChatGPTAuth, control } = await harness(t)
  control.credentials.active = { kind: 'chatgpt', clientId: 'registered-desktop' }
  control.credentials.chatgpt = {
    'registered-desktop': {
      clientId: 'registered-desktop',
      idToken: 'identity-hint',
      email: 'user@example.test'
    }
  }
  const events = []
  const auth = new ChatGPTAuth({ isDestroyed: () => true }, (event) => events.push(event))
  t.after(() => auth.cancel(false))
  assert.deepEqual(await auth.start(), { ok: true })
  const page = new URL(control.url)
  assert.equal(page.origin + page.pathname, 'https://outreachmaxx.org/desktop/connect')
  assert.equal(page.search, '')
  const handoff = new URLSearchParams(page.hash.slice(1))
  assert.equal(handoff.get('provider'), 'chatgpt')
  const target = new URL(handoff.get('authorization'))
  assert.equal(target.origin, 'https://auth.openai.com')
  assert.equal(target.searchParams.get('client_id'), 'registered-desktop')
  for (const field of ['id_token_hint', 'login_hint', 'agent_name_hint', 'code_verifier'])
    assert.ok(!target.searchParams.has(field))
  assert.equal(target.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(target.searchParams.get('code_challenge').length, 43)
  const callback = new URL(target.searchParams.get('redirect_uri'))
  assert.equal(callback.hostname, '127.0.0.1')
  assert.equal(callback.pathname, '/auth/callback')
  callback.searchParams.set('error', 'access_denied')
  callback.searchParams.set('state', 'invalid')
  const mismatch = await fetch(callback)
  assert.equal(mismatch.status, 400)
  assert.match(await mismatch.text(), /Check your sign-in request/)
  callback.searchParams.set('state', target.searchParams.get('state'))
  const duplicate = new URL(callback)
  duplicate.searchParams.append('state', target.searchParams.get('state'))
  assert.equal((await fetch(duplicate)).status, 400)
  assert.deepEqual(events, [])
  const response = await fetch(callback)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
  const html = await response.text()
  assert.match(html, /ChatGPT wasn’t connected/)
  assert.ok(!html.includes(target.searchParams.get('state')))
  assert.doesNotMatch(html, /access_denied|identity-hint|example\.test/)
  assert.equal(events.length, 1)
  assert.match(events[0].message, /denied/)
})

for (const accepted of [true, false]) {
  test(
    'OpenRouter browser handoff on ' +
      (accepted ? 'approval' : 'denial') +
      ' keeps the key in the desktop',
    async (t) => {
      const { authorizeRouter } = await harness(t, true)
      const { promise: launch, resolve } = Promise.withResolvers()
      const controller = new AbortController()
      t.after(() => controller.abort())
      const original = globalThis.fetch
      let challenge = ''
      let exchanges = 0
      t.mock.method(globalThis, 'fetch', async (url, init) => {
        assert.equal(url, 'https://openrouter.ai/api/v1/auth/keys')
        assert.ok(accepted)
        assert.equal(init.redirect, 'error')
        const request = JSON.parse(init.body)
        assert.equal(
          createHash('sha256').update(request.code_verifier).digest('base64url'),
          challenge
        )
        exchanges++
        return Response.json({ key: 'stored-in-app' })
      })
      const result = authorizeRouter(async (url) => resolve(url), controller.signal)
      const outcome = accepted ? result : assert.rejects(result, /canceled/)
      const page = new URL(await launch)
      assert.equal(page.origin + page.pathname, 'https://dev.outreachmaxx.org/desktop/connect')
      assert.equal(page.search, '')
      const params = new URLSearchParams(page.hash.slice(1))
      assert.equal(params.get('provider'), 'openrouter')
      const target = new URL(params.get('authorization'))
      assert.equal(target.origin + target.pathname, 'https://openrouter.ai/auth')
      assert.equal(target.searchParams.get('key_label'), 'OutreachMaxx')
      assert.equal(target.searchParams.get('code_challenge_method'), 'S256')
      challenge = target.searchParams.get('code_challenge')
      assert.equal(challenge.length, 43)
      const callback = new URL(target.searchParams.get('callback_url'))
      assert.equal(callback.hostname, 'localhost')
      assert.match(callback.pathname, /^\/callback\/[\w-]{43}$/)
      const wrong = new URL(callback)
      wrong.searchParams.set('code', 'test-code')
      wrong.searchParams.set('state', 'wrong')
      const invalid = await original(wrong)
      assert.equal(invalid.status, 400)
      assert.match(await invalid.text(), /Check your sign-in request/)
      assert.equal(exchanges, 0)
      if (accepted) {
        callback.searchParams.set('state', target.searchParams.get('state'))
        callback.searchParams.set('code', 'test-code')
      } else {
        // OpenRouter omits state on denial.
        callback.searchParams.set('error', 'access_denied')
      }
      const response = await original(callback)
      assert.equal(response.status, 200)
      const html = await response.text()
      assert.match(html, accepted ? /checking the OpenRouter/ : /OpenRouter wasn’t connected/)
      assert.doesNotMatch(html, /test-code|access_denied|stored-in-app/)
      assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
      assert.equal(await outcome, accepted ? 'stored-in-app' : undefined)
      assert.equal(exchanges, accepted ? 1 : 0)
    }
  )
}

test('ChatGPT callback verifies a signed ID token with the desktop registration policy', async (t) => {
  const { SignJWT } = await import('jose')
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const original = globalThis.fetch
  t.after(() => {
    globalThis.fetch = original
  })
  for (const scenario of [
    'valid',
    'missing expiry',
    'different signing algorithm',
    'different nonce',
    'different subject'
  ]) {
    const { ChatGPTAuth, control } = await harness(t)
    control.publicKey = publicKey
    const clientId = 'fixture-desktop'
    control.credentials.active = { kind: 'chatgpt', clientId }
    control.credentials.chatgpt = { [clientId]: { clientId, subject: 'fixture-user' } }
    let saved = false
    control.save = (mutate) => {
      saved = true
      return mutate(control.credentials)
    }
    const event = Promise.withResolvers()
    const auth = new ChatGPTAuth({ isDestroyed: () => true }, event.resolve)
    t.after(() => auth.cancel(false))
    assert.deepEqual(await auth.start(), { ok: true })
    const target = new URL(
      new URLSearchParams(new URL(control.url).hash.slice(1)).get('authorization')
    )
    const alg = scenario === 'different signing algorithm' ? 'PS256' : 'RS256'
    const token = new SignJWT({
      nonce: scenario === 'different nonce' ? 'N'.repeat(43) : target.searchParams.get('nonce')
    })
      .setProtectedHeader({ alg })
      .setIssuer('https://auth.openai.com')
      .setAudience(clientId)
      .setSubject(scenario === 'different subject' ? 'other-user' : 'fixture-user')
      .setIssuedAt()
    if (scenario !== 'missing expiry') token.setExpirationTime('5m')
    const idToken = await token.sign(privateKey)
    globalThis.fetch = async () =>
      Response.json({
        id_token: idToken,
        access_token: 'fixture',
        refresh_token: 'fixture',
        scope: 'resource.invoke chatgpt.tokens.use.direct'
      })
    const callback = new URL(target.searchParams.get('redirect_uri'))
    callback.searchParams.set('state', target.searchParams.get('state'))
    callback.searchParams.set('code', 'fixture')
    assert.equal((await original(callback)).status, 200)
    assert.equal((await event.promise).type, scenario === 'valid' ? 'connected' : 'error', scenario)
    assert.equal(saved, scenario === 'valid', scenario)
  }
})
