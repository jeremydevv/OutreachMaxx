import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { listPackage, extractFile } from '@electron/asar'
import { _electron } from 'playwright'
import { launchPackaged } from './launch-packaged.mjs'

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
    'SystemDrive',
    'WINDIR',
    'ComSpec',
    'PATHEXT',
    'ProgramFiles',
    'ProgramFiles(x86)',
    'ProgramData',
    'PROCESSOR_ARCHITECTURE',
    'OS',
    'USERNAME',
    'USERDOMAIN',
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
  const args = [
    '--user-data-dir=' + dir,
    '--no-first-run',
    ...(mac ? ['--use-mock-keychain'] : []),
    ...(win ? ['--disable-gpu'] : []),
    ...(process.platform === 'linux' ? ['--ozone-platform=x11', '--disable-gpu'] : [])
  ]
  const dev = process.env.OUTREACH_BUILD_CHANNEL === 'development'
  const profile = dev ? 'OutreachMaxx Development' : 'OutreachMaxx Desktop'
  let desktop
  try {
    let page
    if (win || (mac && process.argv.includes('--direct'))) {
      desktop = await launchPackaged(binary, env, args, asar)
      page = desktop.page
      if (win) {
        const roots = [dir]
        if (process.env.GITHUB_ACTIONS === 'true') roots.push(process.env.APPDATA)
        assert.ok(
          roots.some((base) => base && existsSync(join(base, profile))),
          'Unexpected profile'
        )
      }
    } else {
      desktop = await _electron.launch({ executablePath: binary, env, args, timeout: 40000 })
      page = await desktop.firstWindow({ timeout: 30000 })
      const state = await desktop.evaluate(({ app }) => ({
        packaged: app.isPackaged,
        name: app.getName(),
        version: app.getVersion()
      }))
      assert.equal(state.packaged, true)
      assert.equal(state.version, pkg.version)
      assert.equal(state.name, profile)
    }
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
    }
    console.log('Packaged desktop launch verified for', profile)
  } finally {
    await desktop?.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
  }
}
