import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { constants, existsSync, readFileSync, realpathSync } from 'node:fs'
import { cp, mkdtemp, rm, mkdir, writeFile, rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { bundleService } from '../../scripts/desktop/bundle.mjs'
import { providers } from './providers.mjs'

// Start the release executable and embedded React assets out of an isolated
// copy. Only the provider adapter in the test copy can use fixture accounts.
if (process.platform !== 'darwin') throw Error('macOS only')
// macOS exposes its temporary directory through the /var symlink. Resolve
// it before spawning so Tauri's executable path checks stay enabled.
const dir = await mkdtemp(join(realpathSync(tmpdir()), 'omx-tauri-release-'))
const source = resolve('src-tauri/target/release/bundle/macos/OutreachMaxx.app')
const app = join(dir, 'OutreachMaxx.app')
const runtime = join(app, 'Contents/Resources/runtime')
const observer = join(dir, 'window-state')
const fixture = join(dir, 'fixture.json')
const check = join(dir, 'started')
const home = join(dir, 'isolated-home')
// Wait long enough for a hidden macOS webview to be suspended. A slow
// service must still reach the real release UI, even without user input.
const slow = process.argv.includes('--delayed-start')
const expected =
  readFileSync(join(source, 'Contents/Resources/runtime/channel'), 'utf8') === 'development'
    ? 'OutreachMaxx Development'
    : 'OutreachMaxx Desktop'
let child
try {
  execFileSync('xcrun', [
    'clang',
    '-fobjc-arc',
    '-framework',
    'AppKit',
    '-framework',
    'CoreGraphics',
    'tests/desktop/window-state.m',
    '-o',
    observer
  ])
  await mkdir(home, { mode: 0o700 })
  await writeFile(fixture, '{}')
  await cp(source, app, { recursive: true, mode: constants.COPYFILE_FICLONE })
  await bundleService({
    destination: runtime,
    development: true,
    plugins: providers,
    entry: 'tests/desktop/worker.mjs'
  })
  const entry = join(runtime, 'service/main/index.cjs')
  await rename(entry, entry + '.fixture.cjs')
  await writeFile(
    entry,
    `
    const fs=require('node:fs')
    if(!fs.realpathSync(process.argv[2]).startsWith(fs.realpathSync(${JSON.stringify(home)})+'/'))process.exit(29)
    if(require('node:path').basename(process.argv[2])!==${JSON.stringify(expected)})process.exit(30)
    process.env.OUTREACH_TEST_STATE=${JSON.stringify(fixture)}
    const write=process.stdout.write.bind(process.stdout)
    process.stdout.write=(line,...rest)=>{
      const frame=JSON.parse(line)
      if(frame.id && frame.result?.connected===false)fs.writeFileSync(${JSON.stringify(check)},'ok')
      return write(line,...rest)
    }
    if (${slow}) setTimeout(() => require('./index.cjs.fixture.cjs'), 9200)
    else require('./index.cjs.fixture.cjs')
  `
  )
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', app], {
    stdio: 'pipe'
  })
  const binary = join(app, 'Contents/MacOS/outreachmaxx')
  child = spawn(binary, [], {
    stdio: 'ignore',
    cwd: home,
    env: {
      HOME: home,
      CFFIXED_USER_HOME: home,
      TMPDIR: dir,
      LANG: 'en_US.UTF-8',
      PATH: '/usr/bin:/bin'
    }
  })
  const exit = new Promise((resolve) =>
    child.once('exit', (code, signal) => resolve({ code, signal }))
  )
  const end = Date.now() + (process.arch === 'x64' ? 60000 : 15000)
  let frame, observed, observerStatus
  while (Date.now() < end && child.exitCode === null) {
    if (existsSync(check)) {
      const res = spawnSync(observer, [String(child.pid), 'state'], { encoding: 'utf8' })
      observerStatus = res.status
      if (res.status === 0) {
        const next = res.stdout.trim().split(' ').map(Number)
        observed = next
        // AppKit can briefly return a smaller frame during its opening animation.
        // CoreGraphics rounds fractional point boundaries outwards on scaled displays.
        if ([1120, 1121].includes(next[0]) && [760, 761].includes(next[1])) {
          frame = next
          break
        }
      }
    }
    await delay(80)
  }
  if (!frame) {
    console.error('Isolated release launch diagnostics', {
      accountReady: existsSync(check),
      observed,
      observerStatus,
      exitCode: child.exitCode,
      signal: child.signalCode
    })
  }
  assert(frame, 'No 1120 × 760 window and isolated account-status round trip')
  assert.equal(readFileSync(check, 'utf8'), 'ok')
  assert.equal(JSON.parse(readFileSync(fixture, 'utf8')).sends, undefined)
  console.log(
    'Release host + embedded UI + fixture service verified, ' +
      expected +
      ' window ' +
      frame.join(' × ')
  )
  execFileSync(observer, [String(child.pid), 'quit'])
  const timeout = AbortSignal.timeout(9500)
  const status = await Promise.race([
    exit,
    new Promise((resolve) => timeout.addEventListener('abort', () => resolve(null)))
  ])
  assert.deepEqual(status, { code: 0, signal: null })
  console.log('Clean native Quit' + (slow ? ' after delayed startup' : ''))
} finally {
  if (child && child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
  await rm(dir, { recursive: true, force: true })
}
