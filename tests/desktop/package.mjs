// Exercise shipped dependencies outside the checkout, with a throwaway home.
// Never invoke the user's credential store, a model, OAuth or a live search.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync, readdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { setupReach, water } from '../reach-support.mjs'
import { simplePdf } from './sample-pdf.mjs'

const mac = process.platform === 'darwin'
const ext = process.platform === 'win32' ? '.exe' : ''
const release = resolve('src-tauri/target/release')
const app = join(release, 'bundle/macos/OutreachMaxx.app')
const runtime = mac ? join(app, 'Contents/Resources/runtime') : join(release, 'runtime')
const binary = mac ? join(app, 'Contents/MacOS/outreachmaxx') : join(release, 'outreachmaxx' + ext)
const node = join(runtime, 'node' + ext)
const service = join(runtime, 'service/main/index.cjs')
const home = mkdtempSync(join(tmpdir(), 'omx-bundle-'))
try {
  const env = {
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    TMPDIR: home,
    TEMP: home,
    TMP: home,
    PATH: ''
  }
  if (ext) env.SystemRoot = process.env.SystemRoot
  const all = readdirSync(mac ? app : runtime, { recursive: true })
  assert(
    !all.some((x) =>
      /(?:electron|\.asar$|\.env$|\.db$|\.sqlite$|\.enc$|\.gguf$|test[/\\]fixtures|\.map$)/i.test(x)
    )
  )
  for (const file of [
    'NODE-LICENSE',
    'resources/licenses/Hipo-LICENSE.txt',
    'resources/licenses/Codex-APACHE-2.0.txt',
    'resources/licenses/Tauri-API-MIT.txt',
    'resources/licenses/TanStack-React-Virtual.txt'
  ]) {
    assert(statSync(join(runtime, file)).size > 100, 'Missing license ' + file)
  }
  assert(!readFileSync(binary).includes('qa_report'), 'Test commands in release binary')
  assert(!readFileSync(service).includes('OUTREACH_TEST_STATE'), 'Fixture in production')
  for (const name of [
    node,
    binary,
    join(runtime, 'codex/bin/codex' + ext),
    join(runtime, 'reach/reach' + ext),
    join(runtime, 'reach/reach-evidence' + ext)
  ]) {
    const st = statSync(name)
    assert(st.isFile())
    if (!ext) assert(st.mode & 0o111)
  }
  if (mac) {
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', app])
    for (const name of readdirSync(join(runtime, 'vault'))) {
      const helper = join(runtime, 'vault', name)
      execFileSync('/usr/bin/codesign', ['--verify', '--strict', helper])
      assert(readFileSync(helper).equals(readFileSync(join('.runtime/vault', name))))
    }
    if (process.arch === 'arm64') {
      assert(existsSync(join(runtime, 'inference/llama-server')))
      assert(existsSync(join(runtime, 'inference/LICENSE')))
    }
  }
  const options = {
    cwd: runtime,
    env,
    timeout: mac && process.arch === 'x64' ? 60000 : 15000,
    encoding: 'utf8'
  }
  const args = ['--no-global-search-paths', '--no-warnings']
  const worker = spawnSync(node, [...args, service, home, '0.0'], {
    ...options,
    input: '{"command":"shutdown"}\n'
  })
  assert.equal(worker.status, 0, 'Packaged worker did not start and shut down cleanly')
  const ready = JSON.parse(worker.stdout.trim().split('\n')[0])
  assert.equal(ready.control, 'ready')
  for (const method of [
    'account:status',
    'spaces:save',
    'spaces:load',
    'spaces:search',
    'spaces:deliver',
    'desk:sync'
  ])
    assert(ready.methods.includes(method), method)
  console.log(
    'Packaged service ready with ' +
      ready.methods.length +
      ' operations, no system Node or Electron'
  )
  const verify = `
    const assert = require('node:assert/strict')
    const db=new (require('node:sqlite').DatabaseSync)(':memory:')
    assert.equal(db.prepare('select 2 + 3 as answer').get().answer,5)
    db.close()
    if(require('node:fs').existsSync('node_modules/@napi-rs/keyring')){
      assert.equal(typeof require('@napi-rs/keyring').Entry,'function')
    }
    const {PDFParse}=require('pdf-parse')
    const parser=new PDFParse({data:new Uint8Array(require('node:fs').readFileSync(0))})
    parser.getText().then(async value=>{
      assert.match(value.text,/water model in Python/)
      await parser.destroy()
      console.log('PASS')
    }).catch(()=>{process.exitCode=1})
  `
  const pdf = spawnSync(node, [...args, '-e', verify], { ...options, input: simplePdf() })
  assert.equal(pdf.status, 0, 'The packaged SQLite, keyring or PDF runtime failed')
  assert.match(pdf.stdout, /PASS/)
  console.log('In-memory SQLite and bundled résumé PDF text extraction passed')
  const body = {
    html: '<article><h1>Professor Ana Reed</h1><p>Example University areed@example.edu</p></article>',
    host: 'example.edu',
    name: 'Ana Reed',
    org: 'Example University',
    kind: 'profile',
    roles: ['Professor']
  }
  const evidence = JSON.parse(
    execFileSync(join(runtime, 'reach/reach-evidence' + ext), [], {
      ...options,
      input: JSON.stringify(body) + '\n'
    })
  )
  assert.equal(evidence.rows[0].emailConfirmed, true)
  const reach = await setupReach()
  try {
    const query = (rt) =>
      reach.runReach(rt, water, { limit: 5 }, new AbortController().signal, () => {})
    const warm = await query(reach.runtime)
    assert.equal(warm.found, 5)
    const cached = await query({ ...reach.runtime, directory: join(runtime, 'reach') })
    assert.equal(cached.found, warm.found)
    assert.equal(cached.cacheHits, 1)
    assert.equal(cached.apiRequests + cached.pageReads, 0)
    console.log('Packaged Rust evidence checker and Go encrypted offline cache replay passed')
  } finally {
    await reach.cleanup()
  }
} finally {
  rmSync(home, { recursive: true, force: true })
}
