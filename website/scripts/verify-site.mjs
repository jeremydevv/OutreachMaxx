import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { isAuth, origins, pageFile, pages, repo } from '../shared/site.js'

const environment = process.argv[2]
assert.ok(Object.hasOwn(origins, environment))
const origin = origins[environment]
const development = environment === 'development'
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const request = async (path, status = 200) => {
  const result = await fetch(origin + path, {
    signal: AbortSignal.timeout(15000),
    redirect: 'manual',
    headers: { 'User-Agent': 'OutreachMaxx-Deployment-Check' }
  })
  assert.ok(result.status === status, path + ' returned ' + result.status)
  return result
}

async function verify() {
  const health = await (await request('/health')).json()
  assert.ok(health.ok && health.environment === environment, 'Unexpected environment')
  for (const path of Object.keys(pages)) {
    const response = await request(path, path === '/404' ? 404 : 200)
    const html = await response.text()
    const local = readFileSync('dist' + pageFile(path, environment), 'utf8')
    for (const asset of local.matchAll(/(?:href|src)="(\/assets\/[^"]+)"/g)) {
      assert.ok(html.includes(asset[1]), 'Asset revision mismatch at ' + path)
    }
    assert.ok(html.includes('data-environment="' + environment + '"'), path + ' has the wrong channel')
    if (!development) assert.ok(!html.includes(origins.development), 'Unexpected link at ' + path)
    if (isAuth(path) || development || path === '/404') {
      assert.match(response.headers.get('x-robots-tag') ?? '', /noindex/)
    }
    if (isAuth(path)) assert.match(response.headers.get('cache-control') ?? '', /no-store/)
    if (path === '/') {
      assert.ok(html.includes('/app/workspace.webp') && html.includes('/app/search-small.webp'))
      assert.ok(html.includes(repo))
    }
  }
  const gif = await request('/app/workspace.gif')
  assert.match(gif.headers.get('content-type') ?? '', /image\/gif/)
  assert.equal(sha(Buffer.from(await gif.arrayBuffer())), sha(readFileSync('dist/app/workspace.gif')))
  const robots = await (await request('/robots.txt')).text()
  if (development) {
    assert.match(robots, /Disallow: \/\s*$/)
    await request('/sitemap.xml', 404)
  } else {
    const sitemap = await (await request('/sitemap.xml')).text()
    assert.ok(sitemap.includes(origin + '/download') && !sitemap.includes(origins.development))
  }
  assert.equal((await request('/releases', 308)).headers.get('location'), '/download')
  const session = await (await request('/api/auth/session')).json()
  assert.ok(session.account === null, 'Expected a signed-out browser')
  const catalog = await (await request('/api/catalog')).json()
  assert.equal(catalog.channel, development ? 'preview' : 'stable')
  for (const a of [...Object.values(catalog.assets), ...Object.values(catalog.prereleases ?? {})]) {
    assert.ok(a.url.startsWith(repo + '/releases/download/') || a.url.startsWith('/downloads/'))
    assert.match(a.sha256, /^[a-f0-9]{64}$/)
  }
  console.log('Verified public routes, account isolation, release channel and animation for', environment)
}

for (let attempt = 1; attempt <= 5; attempt++) {
  try {
    await verify()
    break
  } catch (error) {
    if (attempt === 5) throw error
    console.warn('Waiting for the new deployment to reach this region.')
    await delay(4000 * attempt)
  }
}
