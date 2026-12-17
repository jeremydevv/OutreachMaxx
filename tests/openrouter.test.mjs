import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { build } from 'esbuild'
const { outputFiles } = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents:
      'export * from "./src/main/openrouter";export * from "./src/main/openrouter-auth";export * from "./src/main/provider-keys"'
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
  plugins: [
    {
      name: 'browser-only',
      setup(b) {
        b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'empty' }))
        b.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({ contents: 'export const app={}' }))
      }
    }
  ]
})
const client = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
)
const entry = {
  model_id: 'vendor/letters-14b:free',
  tag: 'writer/us',
  provider_name: 'Writer',
  model_name: 'Letters 14B',
  status: 0,
  supported_parameters: ['structured_outputs', 'max_tokens', 'response_format'],
  safety_retention: false,
  pricing: { prompt: '0', completion: '0' }
}
const [route] = client.freeRoutes({ data: [entry] })
const secret = () => randomBytes(32).toString('base64url')
const nativeFetch = globalThis.fetch
function isolate(t, implementation) {
  globalThis.fetch = implementation
  t.after(() => {
    globalThis.fetch = nativeFetch
  })
}

test('named free endpoints need zero prices, active status, schema support and a known retention policy', () => {
  assert.equal(route.endpoint, entry.tag)
  for (const override of [
    { model_id: 'vendor/paid' },
    { model_id: 'openrouter/free' },
    { model_id: '~vendor/latest:free' },
    { status: -2 },
    { tag: 'https://elsewhere.invalid' },
    { safety_retention: true },
    { safety_retention: undefined },
    { supported_parameters: [] },
    { pricing: { prompt: '0', completion: '0', request: '0.001' } },
    { pricing: { prompt: null, completion: 0 } },
    { pricing: { prompt: '', completion: '0' } },
    { pricing: { prompt: '1', completion: 0 } },
    { pricing: { prompt: '0', completion: 0, internal_reasoning: 1 } }
  ])
    assert.equal(client.freeRoutes({ data: [{ ...entry, ...override }] }).length, 0)
  assert.equal(client.freeRoutes({ data: [entry, entry] }).length, 1)
})

test('recently serving intermittent routes remain explicit and rank below healthy choices', () => {
  const partial = {
    ...entry,
    model_id: 'vendor/intermittent:free',
    model_name: 'A smaller model',
    status: -2,
    uptime_last_5m: 40
  }
  const list = client.freeRoutes({ data: [partial, entry] })
  assert.deepEqual(
    list.map((m) => m.model),
    [entry.model_id, partial.model_id]
  )
  assert.equal(list[1].intermittent, true)
  for (const changed of [
    { status: -5 },
    { status: -1 },
    { status: -3 },
    { status: -10 },
    { uptime_last_5m: null },
    { uptime_last_5m: 0 },
    { uptime_last_5m: '40' },
    { uptime_last_5m: 101 },
    { safety_retention: true },
    { pricing: { prompt: '0', completion: '0.01' } },
    { supported_parameters: ['max_tokens'] }
  ])
    assert.equal(client.freeRoutes({ data: [{ ...partial, ...changed }] }).length, 0)
})

test('OpenRouter browser handoff rejects mismatched state, binds the verifier and never echoes the authorized code', async (t) => {
  const key = secret(),
    code = secret()
  let auth
  let exchanges = 0
  const controller = new AbortController()
  t.after(() => controller.abort())
  isolate(t, async (url, options) => {
    exchanges++
    if (String(url) !== 'https://openrouter.ai/api/v1/auth/keys' || options.redirect !== 'error')
      return new Response(null, { status: 400 })
    const body = JSON.parse(options.body)
    const challenge = createHash('sha256').update(body.code_verifier).digest('base64url')
    if (
      body.code !== code ||
      body.code_challenge_method !== 'S256' ||
      challenge !== auth.searchParams.get('code_challenge')
    )
      return new Response(null, { status: 400 })
    return Response.json({ key })
  })
  const answer = await client.authorizeRouter(async (href) => {
    const handoff = new URL(href)
    assert.equal(handoff.origin, 'https://dev.outreachmaxx.org')
    assert.equal(handoff.pathname, '/desktop/connect')
    const params = new URLSearchParams(handoff.hash.slice(1))
    assert.equal(params.get('provider'), 'openrouter')
    auth = new URL(params.get('authorization'))
    assert.equal(auth.origin, 'https://openrouter.ai')
    assert.equal(auth.searchParams.get('code_challenge_method'), 'S256')
    assert.ok(!auth.searchParams.has('code_verifier'))
    const callback = new URL(auth.searchParams.get('callback_url'))
    assert.equal(callback.hostname, 'localhost')
    assert.equal(callback.protocol, 'http:')
    callback.searchParams.set('code', code)
    callback.searchParams.set('state', 'invalid')
    assert.equal((await nativeFetch(callback)).status, 400)
    assert.equal(exchanges, 0)
    callback.searchParams.set('state', auth.searchParams.get('state'))
    const page = await nativeFetch(callback)
    assert.equal(page.status, 200)
    assert.equal(page.headers.get('cache-control'), 'no-store')
    const text = await page.text()
    assert.ok(!text.includes(code) && !text.includes(key))
  }, controller.signal)
  assert.ok(answer === key)
  assert.equal(exchanges, 1)
})

test('cancel closes the pending listener without exchanging anything', async (t) => {
  const ctrl = new AbortController()
  let url,
    calls = 0
  isolate(t, async () => {
    calls++
    throw Error('No exchange allowed')
  })
  await assert.rejects(
    client.authorizeRouter(async (href) => {
      url = new URL(
        new URLSearchParams(new URL(href).hash.slice(1)).get('authorization')
      ).searchParams.get('callback_url')
      ctrl.abort()
    }, ctrl.signal),
    /canceled/
  )
  await assert.rejects(nativeFetch(url))
  assert.equal(calls, 0)
})

test('free completion locks the endpoint and price and does not retry errors or leak diagnostics', async (t) => {
  const key = secret()
  let attempts = 0,
    status = 200,
    result
  const prompt = { instructions: 'First draft', prompt: 'Approved details.' }
  isolate(t, async (url, options) => {
    if (String(url).endsWith('/endpoints/zdr')) {
      assert.equal(options.headers, undefined)
      return Response.json({ data: [entry] })
    }
    assert.equal(String(url), 'https://openrouter.ai/api/v1/chat/completions')
    assert.equal(options.redirect, 'error')
    assert.ok(options.headers.Authorization === 'Bearer ' + key)
    const body = JSON.parse(options.body)
    assert.deepEqual(body.provider, {
      only: [entry.tag],
      allow_fallbacks: false,
      require_parameters: true,
      data_collection: 'deny',
      zdr: true,
      max_price: { prompt: 0, completion: 0, request: 0 }
    })
    assert.equal(body.model, entry.model_id)
    assert.equal(body.response_format.json_schema.strict, true)
    assert.deepEqual(
      body.messages.map((m) => m.role),
      ['system', 'user']
    )
    assert.ok(!JSON.stringify(body).includes(key))
    assert.equal(body.models, undefined)
    attempts++
    return Response.json(result ?? { error: { message: 'PRIVATE-CONTENT' } }, { status })
  })
  const run = () => client.routerDraft(key, route, prompt, new AbortController().signal)
  result = {
    choices: [{ finish_reason: 'stop', message: { content: '{"subject":"One","body":"Two"}' } }],
    usage: { cost: 0 }
  }
  assert.equal(JSON.parse(await run()).body, 'Two')
  result.usage.cost = 0.01
  await assert.rejects(run(), /charge/)
  result.usage.cost = 0
  result.choices[0].finish_reason = 'length'
  await assert.rejects(run(), /finish/)
  result = undefined
  for (status of [429, 401, 402, 403, 404, 500, 503]) {
    const before = attempts
    await assert.rejects(
      run(),
      (e) => !e.message.includes('PRIVATE-CONTENT') && !e.message.includes(key)
    )
    assert.equal(attempts, before + 1)
  }
  const before = attempts
  await assert.rejects(
    client.routerDraft(
      key,
      { ...route, model: 'vendor/paid' },
      prompt,
      new AbortController().signal
    )
  )
  assert.equal(attempts, before)
})

test('an HTML login page or empty success payload cannot verify an OpenRouter key', async (t) => {
  let res
  isolate(t, async () => res)
  for (res of [
    new Response('<html></html>'),
    Response.json({}),
    Response.json({ data: {} }),
    new Response(null, { status: 401 })
  ]) {
    assert.notEqual((await client.verifyProviderKey('openrouter', secret())).status, 'connected')
  }
  res = Response.json({ data: { usage: 0 } })
  assert.equal((await client.verifyProviderKey('openrouter', secret())).status, 'connected')
})

test('paid models require explicit fixed rates and cannot enter the free tier', () => {
  const paid = {
    ...entry,
    model_id: 'vendor/letters',
    pricing: { prompt: '0.000002', completion: '0.0000045' }
  }
  assert.equal(client.freeRoutes({ data: [paid] }).length, 0)
  const [route] = client.routerRoutes({ data: [paid] })
  assert.deepEqual(route.pricing, { input: 2, output: 4.5 })
  for (const extra of [
    { prompt: 0 },
    { completion: -1 },
    { request: 0.01 },
    { unknown: '1' },
    { overrides: [{}] },
    { internal_reasoning: '0.001' }
  ]) {
    assert.equal(
      client.routerRoutes({ data: [{ ...paid, pricing: { ...paid.pricing, ...extra } }] }).length,
      0
    )
  }
  for (const extra of [
    { service_tier: 'priority' },
    { model_id: 'openrouter/auto' },
    { model_id: 'vendor/letters:free' },
    { safety_retention: true }
  ]) {
    assert.equal(client.routerRoutes({ data: [{ ...paid, ...extra }] }).length, 0)
  }
})

test('paid requests pin reviewed host and prices and recheck every draft before transmitting content', async (t) => {
  const paid = {
    ...entry,
    model_id: 'vendor/paid',
    pricing: { prompt: '0.000002', completion: '0.0000045' }
  }
  const [route] = client.routerRoutes({ data: [paid] })
  let requests = 0,
    checks = 0
  isolate(t, async (url, options) => {
    if (String(url).endsWith('/endpoints/zdr')) {
      checks++
      assert.equal(options.headers, undefined)
      return Response.json({ data: [paid] })
    }
    requests++
    const body = JSON.parse(options.body)
    assert.equal(body.model, route.model)
    assert.deepEqual(body.provider.max_price, { prompt: 2, completion: 4.5, request: 0 })
    assert.deepEqual(body.provider.only, [route.endpoint])
    assert.equal(body.provider.allow_fallbacks, false)
    assert.equal(body.provider.zdr, true)
    return Response.json({
      choices: [{ finish_reason: 'stop', message: { content: 'result' } }],
      usage: { cost: 0.003 }
    })
  })
  const run = (choice) =>
    client.routerDraft(
      secret(),
      choice,
      { instructions: 'A', prompt: 'B' },
      new AbortController().signal
    )
  await assert.rejects(run({ ...route, pricing: undefined }))
  await assert.rejects(run({ ...route, host: 'Another host' }))
  await assert.rejects(run({ ...route, pricing: { input: 0, output: 0 } }))
  assert.equal(requests, 0)
  assert.equal(await run(route), 'result')
  paid.pricing.completion = '0.000009'
  await assert.rejects(run(route), /pricing changed/)
  assert.equal(requests, 1)
  assert.equal(checks, 4)
})
