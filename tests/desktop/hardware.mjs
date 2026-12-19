// Run the actual device-discovery code in the packaged Node runtime. It
// can inspect the staged engine, but cannot launch it or write to user data.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, realpathSync, statSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm, rmdir, symlink, writeFile } from 'node:fs/promises'
import { tmpdir, totalmem } from 'node:os'
import { join, resolve } from 'node:path'
import { bundleService } from '../../scripts/desktop/bundle.mjs'

const mac = process.platform === 'darwin'
const windows = process.platform === 'win32'
const release = resolve('src-tauri/target/release')
const runtime = mac
  ? join(release, 'bundle/macos/OutreachMaxx.app/Contents/Resources/runtime')
  : join(release, 'runtime')
const node = join(runtime, windows ? 'node.exe' : 'node')
const version = mac
  ? execFileSync('/usr/bin/sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim()
  : '0.0'
const [major, minor] = version.split('.').map(Number)
const metal = mac && process.arch === 'arm64' && (major > 13 || (major === 13 && minor >= 3))
const supported = metal || (process.platform === 'linux' && process.arch === 'x64')
const root = await mkdtemp(join(realpathSync(tmpdir()), 'omx-tauri-device-'))
const profile = join(root, 'scratch-profile')
const engine = join(runtime, 'inference')
const probe = join(root, 'probe.cjs')
try {
  await mkdir(profile, { mode: 0o700 })
  await bundleService({ destination: root, development: false, entry: 'src/main/models/device.ts' })
  if (supported) {
    assert(statSync(join(engine, 'llama-server')).mode & 0o111)
    assert(existsSync(join(engine, 'LICENSE')))
  }
  if (existsSync(engine) && !windows) await symlink(engine, join(root, 'inference'), 'dir')
  await writeFile(
    probe,
    `
    const assert = require('node:assert/strict')
    assert.equal(process.permission.has('child'), false)
    assert.equal(process.permission.has('fs.write',require('node:path').join(process.argv[2],'Models')), true)
    globalThis.fetch = () => {throw Error('Device detection should stay offline')}
    if (process.argv[4] === 'limited') process.constrainedMemory = () => 2 * 1024**3
    require('./service/main/index.cjs').deviceModels().then(info => {
      assert.ok(!info.loaded && !info.transfer)
      assert.ok(info.models.every(model => !model.installed && !model.partial))
      if (info.recommended) {
        const choice=info.models.find(model=>model.id===info.recommended)
        assert.ok(choice && choice.ram <= info.ram && choice.bytes + 1024**3 <= info.free)
      }
      process.stdout.write(JSON.stringify({
        arch: process.arch, platform: process.platform, ram: info.ram,
        supported: info.supported, catalog: info.models.length, withinBudget: Boolean(info.recommended)
      }))
    })
  `
  )
  const env = { HOME: profile, USERPROFILE: profile, TEMP: root, TMP: root, TMPDIR: root, PATH: '' }
  if (windows) env.SystemRoot = process.env.SystemRoot
  const inspect = (system, mode = 'actual') =>
    JSON.parse(
      execFileSync(
        node,
        [
          '--permission',
          '--no-global-search-paths',
          '--no-warnings',
          '--allow-fs-read=' + root,
          '--allow-fs-read=' + engine,
          '--allow-fs-write=' + profile,
          probe,
          profile,
          system,
          mode
        ],
        { env, cwd: root, encoding: 'utf8', timeout: 20000 }
      )
    )
  const actual = inspect(version)
  assert.equal(actual.arch, process.arch)
  assert.equal(actual.platform, process.platform)
  const limit = process.constrainedMemory()
  assert.equal(actual.ram, Math.floor(Math.min(totalmem(), limit || Infinity) / 1024 ** 3))
  const limited = inspect(version, 'limited')
  assert.equal(limited.ram, Math.min(2, Math.floor(totalmem() / 1024 ** 3)))
  assert.equal(limited.withinBudget, false, 'No model should be recommended under a 2 GiB limit')
  assert.equal(actual.supported, supported)
  assert.equal(actual.catalog > 0, supported)
  if (supported) {
    assert.deepEqual(await readdir(join(profile, 'Models')), [])
    await rm(join(root, 'inference'))
    assert.equal(inspect(version).supported, false, 'Missing engine')
    await symlink(engine, join(root, 'inference'), 'dir')
    if (mac) assert.equal(inspect('13.2').supported, false, 'Unsupported macOS version')
    await rmdir(join(profile, 'Models'))
    await writeFile(join(profile, 'Models'), 'Not a directory')
    assert.equal(inspect(version).supported, false, 'Unavailable model storage')
  }
  console.log('Offline hardware checks passed', JSON.stringify(actual))
} finally {
  await rm(root, { recursive: true, force: true })
}
