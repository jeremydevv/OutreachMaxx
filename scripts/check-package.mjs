import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync
} from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { listPackage, extractFile } from '@electron/asar'
import { _electron } from 'playwright'

const mac = process.platform === 'darwin'
const win = process.platform === 'win32'
const arch = process.arch
const folder = mac
  ? arch === 'arm64'
    ? 'mac-arm64'
    : 'mac'
  : win
    ? 'win-unpacked'
    : 'linux-unpacked'
const root = resolve('dist', folder, ...(mac ? ['OutreachMaxx.app', 'Contents'] : []))
const resources = join(root, mac ? 'Resources' : 'resources')
const binary = mac
  ? join(root, 'MacOS', 'OutreachMaxx')
  : join(root, win ? 'OutreachMaxx.exe' : 'outreachmaxx')
const asar = join(resources, 'app.asar')
const files = listPackage(asar).map((f) => f.replaceAll('\\', '/').replace(/^\//, ''))
for (const name of [
  'out/main/index.js',
  'out/renderer/index.html',
  'out/preload/index.js',
  'package.json'
])
  assert.ok(files.includes(name), 'Missing ' + name)
for (const name of files) {
  assert.match(name, /^(?:(?:node_modules|out|resources)(?:\/|$)|package\.json$)/)
  if (!name.startsWith('node_modules/')) {
    assert.doesNotMatch(
      name,
      /(?:^|\/)(?:tests|docs|fixtures|website|\.env[^/]*)(?:\/|$)|\.(?:map|sqlite|enc|pem|gguf|key)$/i
    )
  }
}
const manifest = JSON.parse(extractFile(asar, 'package.json'))
const pkg = JSON.parse(readFileSync('package.json'))
assert.equal(manifest.version, pkg.version)
assert.equal(manifest.repository.url, pkg.repository.url)
const ext = win ? '.exe' : ''
for (const name of ['reach/reach', 'reach/reach-evidence', 'codex/bin/codex']) {
  assert.ok(statSync(join(resources, name + ext)).size > 1024)
}
if (mac) {
  execFileSync('codesign', ['--verify', '--deep', '--strict', resolve(root, '..')])
  for (const helper of ['OutreachDirectoryKey', 'OutreachAppleAI'])
    assert.ok(existsSync(join(resources, 'vault', helper)))
}
if ((mac && arch === 'arm64') || (!mac && !win && arch === 'x64')) {
  const directory = join(resources, 'inference')
  assert.ok(existsSync(join(directory, 'LICENSE')))
  assert.ok(!readdirSync(directory).some((name) => name.endsWith('.gguf')))
  const release = readFileSync(join(directory, 'release.txt'), 'utf8').split('\n')[0]
  const version = execFileSync(join(directory, 'llama-server'), ['--version'], {
    env: { PATH: '/usr/bin:/bin', ...(mac ? {} : { LD_LIBRARY_PATH: directory }) },
    timeout: 15000,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  })
  console.log('Inference executable verified', release, version.length ? 'with version output' : '')
}
console.log('Verified archive and native helpers for', process.platform, arch, pkg.version)

if (!process.argv.includes('--archive-only')) {
  const dir = mkdtempSync(join(tmpdir(), 'outreach-launch-'))
  const env = {
    HOME: dir,
    USERPROFILE: dir,
    APPDATA: dir,
    LOCALAPPDATA: dir,
    CFFIXED_USER_HOME: dir,
    XDG_CONFIG_HOME: dir,
    XDG_CACHE_HOME: dir,
    XDG_DATA_HOME: dir
  }
  for (const variable of [
    'PATH',
    'SystemRoot',
    'WINDIR',
    'TMPDIR',
    'TMP',
    'TEMP',
    'DISPLAY',
    'XAUTHORITY',
    'DBUS_SESSION_BUS_ADDRESS',
    'XDG_RUNTIME_DIR',
    'XDG_CURRENT_DESKTOP',
    'GNOME_KEYRING_CONTROL',
    'LANG'
  ]) {
    if (process.env[variable]) env[variable] = process.env[variable]
  }
  let desktop
  try {
    desktop = await _electron.launch({
      executablePath: binary,
      env,
      args: [
        '--user-data-dir=' + dir,
        '--no-first-run',
        ...(mac ? ['--use-mock-keychain'] : []),
        ...(process.platform === 'linux' ? ['--ozone-platform=x11', '--disable-gpu'] : [])
      ],
      timeout: 40000
    })
    const page = await desktop.firstWindow({ timeout: 30000 })
    const state = await desktop.evaluate(({ app }) => ({
      packaged: app.isPackaged,
      profile: app.getPath('userData'),
      name: app.getName(),
      version: app.getVersion()
    }))
    assert.equal(state.packaged, true)
    assert.ok(
      realpathSync(state.profile).startsWith(realpathSync(dir) + sep),
      'Expected an isolated desktop profile'
    )
    assert.equal(state.version, pkg.version)
    const dev = process.env.OUTREACH_BUILD_CHANNEL === 'development'
    assert.equal(state.name, dev ? 'OutreachMaxx Development' : 'OutreachMaxx Desktop')
    assert.equal(new URL(page.url()).protocol, 'file:')
    await page
      .getByRole('button', { name: 'Continue locally', exact: true })
      .waitFor({ timeout: 25000 })
    await page
      .getByRole('button', { name: /Sign in with your browser/ })
      .waitFor({ timeout: 10000 })
    if (process.env.CI === 'true') {
      if (process.platform === 'linux') {
        const store = await desktop.evaluate(({ safeStorage }) => ({
          available: safeStorage.isEncryptionAvailable(),
          backend: safeStorage.getSelectedStorageBackend()
        }))
        assert.deepEqual(store, { available: true, backend: 'gnome_libsecret' })
      }
      await page.getByRole('button', { name: 'Continue locally', exact: true }).click()
      await page.getByRole('heading', { name: 'AI assistance' }).waitFor({ timeout: 25000 })
      const access = await page.evaluate(
        async () => (await window.outreachmaxx.spaces.load()).sharedDirectory
      )
      assert.equal(access, dev ? (mac ? 'publish' : 'search') : undefined)
      // Exercise the IPC checks even when the renderer hides every entry point.
      const blocked = !dev
        ? ['mine', 'access', 'enable', 'disable', 'search', 'publish', 'withdraw', 'policy']
        : access === 'search'
          ? ['publish', 'enable']
          : []
      for (const action of blocked) {
        await assert.rejects(
          page.evaluate((input) => window.outreachmaxx.spaces.directory(input), {
            action,
            device: true
          }),
          dev ? /hardware-backed signing key/ : /The shared directory is unavailable/
        )
      }

      // Complete local setup without an account, a model, or a network search.
      await page.getByRole('button', { name: 'Continue without AI', exact: true }).click()
      await page.getByRole('button', { name: 'Set up email later', exact: true }).click()
      await page.getByLabel('Full name', { exact: true }).fill('Jordan Reed')
      await page.getByRole('button', { name: 'Continue', exact: true }).click()
      await page.getByRole('button', { name: 'Add later', exact: true }).click()
      await page.getByLabel('Space name', { exact: true }).fill('Research')
      const topics = page.getByLabel('Research topics', { exact: true })
      await topics.fill('Memory')
      await topics.press('Enter')
      await page.getByRole('button', { name: 'Create Space', exact: true }).click()
      await page.getByRole('button', { name: 'Search directories', exact: true }).waitFor()
      assert.equal(
        await page.getByRole('button', { name: 'Accelerate searches', exact: true }).count(),
        dev ? 1 : 0
      )
      assert.equal(
        await page.getByRole('button', { name: 'Search shared catalog', exact: true }).count(),
        0
      )
      assert.equal(
        await page.getByRole('button', { name: 'Shared directory', exact: true }).count(),
        0
      )
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor()
      assert.equal(
        await page.getByRole('button', { name: 'Catalog settings', exact: true }).count(),
        dev ? 1 : 0
      )
      assert.equal(
        await page.getByRole('button', { name: 'Manage contributions', exact: true }).count(),
        0
      )
      assert.equal(
        await page.getByRole('heading', { name: 'Shared catalog', exact: true }).count(),
        dev ? 1 : 0
      )
      if (dev) {
        await page.getByRole('button', { name: 'Catalog settings', exact: true }).click()
        await page.getByRole('button', { name: /Sign in with your browser/ }).waitFor()
        await page.getByRole('button', { name: 'All settings', exact: true }).click()
        await page.getByRole('button', { name: 'Catalog settings', exact: true }).waitFor()
      }
      console.log('Verified local setup, faculty search controls and directory access')
    }
    console.log('Packaged desktop launch verified for', state.name)
  } finally {
    await desktop?.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
  }
}
