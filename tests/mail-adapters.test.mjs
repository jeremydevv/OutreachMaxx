import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const dir = await mkdtemp(join(tmpdir(), 'outreach-adapter-'))
const output = join(dir, 'adapters.cjs')
await build({
  entryPoints: ['src/main/mail-adapters.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  packages: 'external',
  outfile: output,
  nodePaths: [resolve('node_modules')],
  plugins: [
    {
      name: 'provider-boundaries',
      setup(b) {
        b.onResolve({ filter: /^\.\/email-service$/ }, () => ({ path: 'email', namespace: 'test' }))
        b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
          contents: 'export async function refreshSession(s){return s}'
        }))
      }
    }
  ]
})
// External production packages resolve from the real workspace; test output stays in its temp directory.
const module = { exports: {} }
const { readFile } = await import('node:fs/promises')
new Function('require', 'module', 'exports', await readFile(output, 'utf8'))(
  require,
  module,
  module.exports
)
const adapters = module.exports
const account = { id: 'a', provider: 'outlook', email: 'student@example.test', health: 'Connected' }
const draft = {
  id: 'draft',
  to: 'prof@example.edu',
  subject: 'Research ✓',
  body: 'Exact body.',
  references: ['<prior>'],
  inReplyTo: '<prior>',
  attachments: [{ id: 'file', name: 'test.txt', size: 5, sha256: 'test' }]
}
const store = {
  get: (kind) =>
    kind === 'secrets'
      ? {
          kind: 'oauth',
          session: {
            provider: 'outlook',
            email: account.email,
            accessToken: 'fixture',
            refreshToken: 'refresh',
            expiresAt: Date.now() + 3600000
          }
        }
      : { data: Buffer.from('hello').toString('base64') },
  put() {
    /* No persistent store is needed by this transport fixture. */
  },
  remove() {
    /* No persistent store is needed by this transport fixture. */
  }
}
test('MIME snapshots exact attachments, sender and reply threading', async () => {
  const raw = await adapters.mimeForDraft(store, account, draft)
  const { simpleParser } = require('mailparser')
  const parsed = await simpleParser(raw)
  assert.equal(parsed.from.value[0].address, account.email)
  assert.equal(parsed.text.trim(), draft.body)
  assert.equal(parsed.messageId, '<draft@outreachmaxx.local>')
  assert.equal(parsed.inReplyTo, '<prior>')
  assert.equal(parsed.attachments[0].content.toString(), 'hello')
})
test('Graph rejects hostile cursors, recovers an expired checkpoint, and retains threading', async () => {
  assert.throws(() => adapters.trustedGraphUrl('https://evil.example/v1.0/token'))
  const original = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url) => {
    calls.push(url)
    return calls.length === 1
      ? new Response('', { status: 410 })
      : Response.json({
          value: [
            {
              id: 'provider',
              internetMessageId: '<reply>',
              from: { emailAddress: { address: 'prof@example.edu' } },
              toRecipients: [{ emailAddress: { address: account.email } }],
              subject: 'Reply',
              body: { content: 'Can we talk?' },
              internetMessageHeaders: [{ name: 'In-Reply-To', value: '<draft@outreachmaxx.local>' }]
            }
          ],
          '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/delta?cursor=next'
        })
  }
  try {
    const batches = []
    for await (const b of adapters.syncOutlook(
      { accessToken: 'fixture' },
      account,
      new Set(['prof@example.edu']),
      { inbox: { cursor: 'https://graph.microsoft.com/v1.0/expired' } }
    ))
      batches.push(b)
    assert.ok(calls[1].includes('/mailFolders/inbox/messages/delta'))
    assert.equal(batches[0].messages[0].inReplyTo, '<draft@outreachmaxx.local>')
    assert.ok(batches[0].checkpoint.cursor.includes('cursor=next'))
  } finally {
    globalThis.fetch = original
  }
})
test('Graph throttling carries Retry-After without retrying submission or discarding cursor', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async () =>
    new Response('', { status: 429, headers: { 'Retry-After': '600' } })
  try {
    await assert.rejects(
      async () => {
        for await (const batch of adapters.syncOutlook(
          { accessToken: 'fixture' },
          account,
          new Set(),
          {}
        ))
          void batch
      },
      (e) => e.status === 429 && e.retryAt > Date.now() + 590000
    )
  } finally {
    globalThis.fetch = original
  }
})

test('password credentials and unsupported providers cannot reach the network', async () => {
  const original = globalThis.fetch
  let requests = 0
  globalThis.fetch = async () => {
    requests++
    throw Error('unexpected network request')
  }
  try {
    for (const [provider, secret] of [
      ['icloud', { kind: 'icloud', login: 'legacy@icloud.test', password: 'synthetic' }],
      ['gmail', { kind: 'icloud', login: 'legacy@gmail.test', password: 'synthetic' }],
      [
        'gmail',
        {
          kind: 'oauth',
          session: { provider: 'outlook', email: account.email, accessToken: 'fixture' }
        }
      ]
    ]) {
      const legacyStore = { ...store, get: () => secret }
      await assert.rejects(adapters.credential(legacyStore, { ...account, provider }), /OAuth/)
      await assert.rejects(
        adapters.submitMail(legacyStore, { ...account, provider }, draft),
        (e) => e instanceof adapters.SubmissionError && !e.uncertain
      )
    }
    assert.equal(requests, 0)
    assert.equal(adapters.verifyIcloud, undefined)
    assert.equal(adapters.syncIcloud, undefined)
  } finally {
    globalThis.fetch = original
  }
})

test('Gmail quota errors preserve fetched messages and resume without downloading saved mail again', async () => {
  const original = globalThis.fetch
  const gmail = { ...account, provider: 'gmail' }
  const saved = new Set()
  const raw = Buffer.from(
    'From: prof@example.edu\r\nTo: student@example.test\r\nSubject: Fixture reply\r\nMessage-ID: <fixture@example.edu>\r\n\r\nA harmless fixture reply.'
  ).toString('base64url')
  let throttled = true
  const calls = []
  globalThis.fetch = async (url) => {
    const u = new URL(url)
    calls.push(u.pathname)
    if (u.pathname.endsWith('/messages'))
      return Response.json({ messages: [{ id: 'one' }, { id: 'two' }, { id: 'three' }] })
    if (u.pathname.endsWith('/three') && throttled)
      return Response.json(
        { error: { status: 'PERMISSION_DENIED', errors: [{ reason: 'rateLimitExceeded' }] } },
        { status: 403, headers: { 'Retry-After': '600' } }
      )
    return Response.json({ raw })
  }
  try {
    await assert.rejects(
      async () => {
        for await (const batch of adapters.syncGmail(
          { accessToken: 'fixture' },
          gmail,
          new Set(['prof@example.edu']),
          saved
        ))
          for (const m of batch.messages) saved.add(m.providerId)
      },
      (e) => e.status === 403 && e.retryAt > Date.now() + 590000 && !/Reconnect/.test(e.message)
    )
    assert.deepEqual([...saved], ['one', 'two'])
    throttled = false
    calls.length = 0
    const received = []
    for await (const batch of adapters.syncGmail(
      { accessToken: 'fixture' },
      gmail,
      new Set(['prof@example.edu']),
      saved
    ))
      received.push(...batch.messages)
    assert.deepEqual(
      received.map((m) => m.providerId),
      ['three']
    )
    assert.equal(
      calls.some((p) => p.endsWith('/one') || p.endsWith('/two')),
      false
    )
  } finally {
    globalThis.fetch = original
  }
})

test('mixed Gmail contacts restrict self-mail to both From and To without hiding real correspondents', async () => {
  const original = globalThis.fetch
  const queries = []
  globalThis.fetch = async (url) => {
    queries.push(new URL(url).searchParams.get('q'))
    return Response.json({ messages: [] })
  }
  try {
    const gmail = { ...account, provider: 'gmail' }
    for await (const batch of adapters.syncGmail(
      { accessToken: 'fixture' },
      gmail,
      new Set([gmail.email, 'prof@example.edu']),
      new Set()
    ))
      void batch
    assert.equal(queries.length, 1)
    assert.ok(queries[0].includes('(from:' + gmail.email + ' to:' + gmail.email + ')'))
    assert.ok(queries[0].includes('(from:prof@example.edu OR to:prof@example.edu)'))
    assert.equal(queries[0].includes('rfc822msgid:'), false)
  } finally {
    globalThis.fetch = original
  }
})
