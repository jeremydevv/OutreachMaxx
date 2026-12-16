import test from 'node:test'
import assert from 'node:assert/strict'
import { assetPlatform, catalog, selectAssets, repository } from '../worker/releases.js'
import worker from '../worker/index.js'
import { origins, repo } from '../shared/site.js'

const checksum = 'a'.repeat(64)
const file = (name, extra = {}) => ({
  name,
  size: 7,
  state: 'uploaded',
  digest: 'sha256:' + checksum,
  ...extra
})
const release = (
  tag_name = 'desktop-v2.0.0',
  assets = [file('outreachmaxx-2.0.0.dmg')],
  overrides = {}
) => ({
  tag_name,
  assets,
  prerelease: false,
  draft: false,
  published_at: '2026-12-01T00:00:00Z',
  ...overrides
})
const env = { APP_ENV: 'production' }
const dev = { APP_ENV: 'development' }
const unavailable = (t) =>
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }))
test('versioned GitHub installers map to their real desktop platform, excluding auxiliary files', () => {
  for (const [name, id] of Object.entries({
    'OutreachMaxx-0.1.3-arm64.zip': 'mac',
    'OutreachMaxx-1.2.3-linux-x64.AppImage': 'linux',
    'OutreachMaxx-1.2.3-mac-arm64.dmg': 'mac',
    'OutreachMaxx-1.2.3-win-x64.exe': 'windows',
    'OutreachMaxx-1.2.3-mac-arm64.zip': 'mac',
    'outreachmaxx-0.3.23.dmg': 'mac',
    'OutreachMaxx-0.3.1-mac-x64.zip': 'macIntel',
    'OutreachMaxx-0.1.0-win-x64.zip': 'windows',
    'outreachmaxx-0.3.23-setup.exe': 'windows',
    'OutreachMaxx-0.3.23-x64.dmg': 'macIntel'
  }))
    assert.equal(assetPlatform(name), id, name)
  for (const name of [
    'OutreachMaxx-0.3.1.zip',
    'OutreachMaxx-1.2.0-win-arm64.exe',
    'latest-mac.yml',
    'outreachmaxx-0.1.0.dmg.blockmap',
    'OutreachMaxx-2.1.3-x64.zip',
    '../OutreachMaxx-2.1.3.dmg',
    'Foo-0.1.0-arm64.zip',
    'OutreachMaxx-1.2.0-arm64.zip.exe',
    undefined
  ])
    assert.equal(assetPlatform(name), null, name)
})
test('latest eligible release is selected separately for each platform and channel', () => {
  const feed = [
    release(
      'desktop-v1.4.0',
      [file('OutreachMaxx-1.4.0-mac-x64.zip'), file('OutreachMaxx-1.4.0-mac-arm64.zip')],
      { published_at: '2026-01-01T00:00:00Z' }
    ),
    release('desktop-v2.0.0', [
      file('OutreachMaxx-2.0.0-arm64.zip'),
      file('outreachmaxx-2.0.0.dmg')
    ]),
    release('v3.0.0', [file('OutreachMaxx-3.0.0-arm64.zip')], { draft: true }),
    release('v4.0.0', [file('OutreachMaxx-4.0.0-arm64.zip')], { prerelease: true })
  ]
  const stable = selectAssets(feed, 'production')
  assert.equal(stable.mac.name, 'outreachmaxx-2.0.0.dmg')
  assert.equal(stable.mac.url, repo + '/releases/download/desktop-v2.0.0/outreachmaxx-2.0.0.dmg')
  assert.equal(stable.macIntel.version, '1.4.0')
  assert.equal(stable.windows, undefined)
  assert.equal(selectAssets(feed, 'development').mac.version, '4.0.0')
  assert.deepEqual(selectAssets(feed, 'unknown'), {})
})
test('withdrawn builds, redirected links, mismatched tags, drafts and unsigned metadata stay out', () => {
  const name = 'outreachmaxx-2.0.0.dmg'
  const feed = [
    ...[
      { state: 'new' },
      { size: -1 },
      { size: 0 },
      { digest: undefined },
      { digest: 'sha256:no' },
      { digest: 42 },
      { browser_download_url: 'https://example.test/setup.dmg' }
    ].map((f) => release(undefined, [file(name, f)])),
    ...['../v2', 'preview-1', 'development-123', 'v1.1.0', 'v2.0.0-beta'].map((tag) =>
      release(tag)
    ),
    release('v2.0.0', undefined, { draft: undefined }),
    release('main', [file('OutreachMaxx-2.0.1-rc.1.dmg')]),
    release('main', undefined, { published_at: 'invalid' })
  ]
  assert.deepEqual(selectAssets(feed, 'production'), {})
})
test('unavailable releases stay empty, with no cross-channel fallback', async (t) => {
  unavailable(t)
  for (const channel of [dev, env]) {
    const data = await catalog(channel)
    assert.equal(data.channel, channel === dev ? 'preview' : 'stable')
    assert.equal(data.live, false)
    assert.deepEqual(data.assets, {})
  }
  assert.deepEqual(await repository(), {stars:null})
  const r = await worker.fetch(new Request(origins.production + '/api/catalog?channel=preview'), env)
  assert.equal((await r.json()).channel, 'stable')
})
test('prereleases redirect only from development, on the canonical repository', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json([release('v2.0.0', undefined, {prerelease:true})]))
  const data = await catalog(dev)
  const response = await worker.fetch(new Request(origins.development + '/downloads/mac'),dev)
  assert.equal(response.status,302)
  assert.equal(response.headers.get('location'), data.assets.mac.url)
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
  assert.ok(data.assets.mac.url.startsWith('https://github.com/jeremydevv/OutreachMaxx/releases/download/'))
  assert.equal((await worker.fetch(new Request(origins.production + '/downloads/mac'), env)).status,404)
})
test('live GitHub refresh sends no session or arbitrary request data, and respects an empty release list', async (t) => {
  const seen = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const req = new Request(url, init)
    seen.push(req)
    return Response.json(url.includes('/releases') ? [] : { private: false, stargazers_count: 5 })
  })
  const response = await worker.fetch(
    new Request(origins.development + '/api/catalog?next=https://untrusted.example', {
      headers: { Cookie: 'fixture=1', Authorization: 'Bearer disconnected' }
    }),
    dev
  )
  const data = await response.json()
  assert.equal(data.live, true)
  assert.deepEqual(data.assets, {})
  assert.deepEqual(await repository(), { stars: 5 })
  assert.equal(seen.length, 2)
  for (const r of seen) {
    assert.equal(new URL(r.url).origin, 'https://api.github.com')
    assert.equal(r.redirect, 'manual')
    assert.equal(r.headers.get('cookie'), null)
    assert.equal(r.headers.get('authorization'), null)
    assert.doesNotMatch(r.url, /next=/)
  }
})
function mirror(overrides = {}, head = {}) {
  let reads = 0
  const item = {
    key: 'releases/v2.0.0/outreachmaxx-2.0.0.dmg',
    size: 7,
    version: '2.0.0',
    sha256: checksum,
    ...overrides
  }
  const object = { size: 7, httpEtag: '"fixture"', ...head }
  return {
    APP_ENV: 'production',
    reads: () => reads,
    DOWNLOADS: {
      head: async () => object,
      get: async (key, opts) => {
        if (key === 'releases/latest.json') {
          reads++
          return { json: async () => ({ mac: item }) }
        }
        assert.equal(key, item.key)
        const { offset = 0, length = 7 } = opts.range || {}
        return { ...object, range: opts.range, body: 'ABCDEFG'.slice(offset, offset + length) }
      }
    }
  }
}
test('a current mirror supports HEAD, ordinary downloads, resumable downloads and unsatisfiable ranges', async (t) => {
  unavailable(t)
  const env = mirror()
  const fetchFile = (range, method = 'GET') =>
    worker.fetch(
      new Request(origins.production + '/downloads/mac', {
        method,
        headers: range ? { Range: range } : {}
      }),
      env
    )
  const first = await fetchFile()
  assert.equal(await first.text(), 'ABCDEFG')
  assert.equal(env.reads(), 1)
  assert.equal(
    first.headers.get('content-disposition'),
    'attachment; filename="outreachmaxx-2.0.0.dmg"'
  )
  assert.equal((await fetchFile(null, 'HEAD')).body, null)
  assert.equal((await fetchFile('bytes=7-8')).status, 416)
  const response = await fetchFile('bytes=2-4')
  assert.equal(response.status, 206)
  assert.equal(response.headers.get('content-range'), 'bytes 2-4/7')
  assert.equal(await response.text(), 'CDE')
  assert.equal(await (await fetchFile('bytes=-2')).text(), 'FG')
  assert.equal(await (await fetchFile('bytes=5-')).text(), 'FG')
  assert.equal((await catalog(env)).assets.mac.key, undefined)
})
test('R2 metadata must match its environment, platform, release and uploaded file', async (t) => {
  unavailable(t)
  for (const bad of [
    mirror({ prerelease: true }),
    mirror({ channel: 'development' }),
    mirror({ size: 6 }),
    mirror({ key: 'releases/v2.0.0/OutreachMaxx-2.0.0-win-x64.zip' }),
    mirror({ version: '2.0.1' }),
    mirror({}, { customMetadata: { sha256: 'b'.repeat(64) } })
  ])
    assert.deepEqual((await catalog(bad)).assets, {})
})

test('Public betas use direct verified links and never replace stable endpoint results', async (t) => {
  const preview = release('v2.1.0-beta.1', [
    file('OutreachMaxx-2.1.0-beta.1-mac-arm64.dmg'),
    file('OutreachMaxx-2.1.0-beta.1-linux-x64.AppImage'),
    file('OutreachMaxx-2.1.0-beta.1-win-x64.exe')
  ], { prerelease: true })
  const builds = [preview, release('v2.2.0-dev.1', [
    file('OutreachMaxx-2.2.0-dev.1-win-x64.exe')
  ], { prerelease: true })]
  t.mock.method(globalThis, 'fetch', async () => Response.json(builds))
  const data = await catalog(env)
  assert.deepEqual(data.assets, {})
  assert.deepEqual(Object.keys(data.prereleases).sort(), ['linux', 'mac', 'windows'])
  assert.equal(data.prereleases.windows.version, '2.1.0-beta.1')
  assert.equal((await worker.fetch(new Request(origins.production + '/downloads/mac'), env)).status, 404)
  builds.push(release())
  const next = await catalog(env)
  assert.equal(next.assets.mac.version, '2.0.0')
  assert.equal(next.prereleases.mac.version, '2.1.0-beta.1')
})
