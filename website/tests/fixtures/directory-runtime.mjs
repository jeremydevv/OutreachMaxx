import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { digest } from '../../worker/auth.js'
import { fileURLToPath } from 'node:url'
const webRoot = fileURLToPath(new URL('../../', import.meta.url))
const origin = 'https://dev.outreachmaxx.org'
const ari = {
  name: 'Ari Widget',
  email: 'ari@fixture.edu',
  role: 'Associate Professor',
  org: 'Fixture University',
  website: 'https://fixture.edu/people/ari'
}
const bea = {
  name: 'Bea Test',
  email: 'bea@fixture.edu',
  role: 'Professor',
  org: ari.org,
  website: 'https://fixture.edu/people/bea'
}
const rows = [ari, bea]
const pages = Object.fromEntries(
  rows.map((p, i) => [
    p.website,
    '<!doctype html><html><head><title>' +
      p.org +
      '</title></head><body><main><article><h1>' +
      p.name +
      '</h1><div>' +
      p.role +
      '</div><a href="mailto:' +
      p.email +
      '">Email</a><p>Research interests: ' +
      (i ? 'Interfaces and robotics' : 'Neuroscience and memory') +
      '.</p><script>private fixture</script></article></main></body></html>'
  ])
)
pages[ari.website + '/ambiguous'] = pages[ari.website].replace(
  '</article>',
  '<div>Other User ' + bea.email + '</div></article>'
)
pages[ari.website + '/hidden'] = pages[ari.website].replace('<h1>', '<h1 hidden>')
pages[ari.website + '/private'] = pages[ari.website].replace(
  '<head>',
  '<head><meta name="robots" content="noindex">'
)
pages[ari.website + '/split'] = pages[ari.website].replace(
  '<a href=',
  '</article><article><h2>Different Person</h2><a href='
)
const sections =
  '<html><head><title>Fixture University</title></head><body><article>' +
  '<div class="profile-header"><h1>Ari Widget</h1><p>Associate Professor</p></div>' +
  '<div class="profile-body"><section><a href="mailto:ari@fixture.edu">Email</a></section></div>' +
  '</article></body></html>'
pages[ari.website + '/sections'] = sections
pages[ari.website + '/two-headers'] = sections.replace(
  '<article>',
  '<article><div class="profile-header">Bea Test</div>'
)
pages[ari.website + '/other-person'] = sections.replace(
  '<section>',
  '<section class="person">Bea Test'
)
pages[ari.website + '/another-article'] = sections.replace(
  '<div class="profile-body">',
  '</article><article><div class="profile-body">'
)
pages[ari.website + '/misattributed'] = sections
  .replace('Ari Widget', 'Bea Test')
  .replace('<section>', '<section>Research with Ari Widget')
pages[ari.website + '/outage'] = 'outage'
pages[ari.website + '/moved'] = 'redirect'
pages[ari.website + '/wrong'] = pages[bea.website]

async function setup(t) {
  const contents = [
    'import worker from "./worker/index.js"; const fixtures=' + JSON.stringify(pages) + ';',
    'globalThis.fetch=async(url,init)=>{ if(init.redirect!=="manual"||!(url in fixtures))throw Error("unknown fixture"); if(fixtures[url]==="outage")return new Response(null,{status:503});if(fixtures[url]==="redirect")return new Response(null,{status:302}); return new Response(fixtures[url],{headers:{"content-type":"text/html"}}) };',
    'export default {fetch(r,env){return worker.fetch(r,env)}}'
  ].join('\n')
  const bundle = await build({
    stdin: { resolveDir: webRoot, contents },
    bundle: true,
    platform: 'browser',
    format: 'esm',
    write: false
  })
  const runtime = new Miniflare({
    logRequests: false,
    workers: [
      {
        config: {
          name: 'directory-local',
          compatibilityDate: '2026-11-13',
          env: {
            AUTH_DB: { type: 'd1', name: 'local-accounts' },
            FACULTY: { type: 'r2', name: 'local-faculty' },
            APP_ENV: { type: 'text', value: 'development' },
            DIRECTORY_SECRET: { type: 'text', value: 'fixture-only'.repeat(4) }
          },
          manifest: {
            mainModule: 'index.js',
            modules: { 'index.js': { type: 'esm', contents: bundle.outputFiles[0].text } }
          }
        }
      }
    ]
  })
  t.after(() => runtime.dispose())
  const db = await runtime.getD1Database('AUTH_DB')
  const bucket = await runtime.getR2Bucket('FACULTY')
  for (const filename of ['0001_accounts.sql', '0002_directory.sql', '0003_directory_trust.sql']) {
    const migration = await readFile(
      new URL('../../migrations/' + filename, import.meta.url),
      'utf8'
    )
    for (const statement of migration
      .replace(/^--.*$/gm, '')
      .trim()
      .split(/;\s*(?=(?:CREATE|ALTER)\s)/))
      await db.prepare(statement).run()
  }
  for (const [i, key] of ['A', 'B', 'C', 'D'].entries()) {
    await db
      .prepare('INSERT INTO accounts VALUES(?,?,?,?,1)')
      .bind('member' + i, 'fixture' + i, key + '@example.test', 'Fixture')
      .run()
    await db
      .prepare('INSERT INTO sessions VALUES(?,?,?,?,?)')
      .bind(
        await digest(key.repeat(43)),
        'member' + i,
        'unused',
        i === 3 ? 100 : Math.floor(Date.now() / 1000) + 8600,
        i === 2 ? 'browser' : 'desktop'
      )
      .run()
  }
  const devices = new Map()
  const sign = async (input, member = 'A', device = member) => {
    if (!devices.has(device))
      devices.set(
        device,
        await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
          'sign',
          'verify'
        ])
      )
    const pair = devices.get(device)
    const publicKey = Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString(
      'base64url'
    )
    const checksum = await digest(JSON.stringify(input))
    const { nonce } = await call('challenge', { publicKey, checksum }, member)
    const message = ['OutreachMaxx directory v1', origin, 'publish', nonce, checksum].join('\n')
    const signature = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      pair.privateKey,
      new TextEncoder().encode(message)
    )
    return {
      'X-Directory-Key': publicKey,
      'X-Directory-Nonce': nonce,
      'X-Directory-Signature': Buffer.from(signature).toString('base64url')
    }
  }
  const approve = async (id) => {
    const record = await db
      .prepare('SELECT record_hash,object_key FROM directory_profiles WHERE id=?')
      .bind(id)
      .first()
    assert.ok(record)
    await db
      .prepare(
        'UPDATE directory_profiles SET reviewed_at=unixepoch() WHERE id=? AND record_hash=? AND object_key=?'
      )
      .bind(id, record.record_hash, record.object_key)
      .run()
  }
  const call = async (action, input = {}, key = 'A', status = 200, extra) => {
    if (action === 'publish' && extra === undefined && status === 200)
      extra = await sign(input, key)
    const response = await runtime.dispatchFetch(origin + '/api/directory/' + action, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + key.repeat(43),
        ...extra
      },
      body: JSON.stringify(input)
    })
    const txt = await response.text()
    assert.equal(response.status, status, action + ' ' + response.status + ' ' + txt.slice(0, 150))
    assert.match(response.headers.get('Cache-Control'), /no-store/)
    return JSON.parse(txt)
  }
  return { call, db, bucket, runtime, sign, approve }
}

export { setup, origin, ari, bea, rows }
