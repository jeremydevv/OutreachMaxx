/* eslint-disable @typescript-eslint/explicit-function-return-type -- Node build and launcher. */
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { availableParallelism } from 'node:os'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'

const root = resolve(import.meta.dirname, '../..')
process.chdir(root)
const flags = new Set(process.argv.slice(2))
const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
const development =
  flags.has('--development') ||
  process.env.OUTREACH_BUILD_CHANNEL === 'development' ||
  process.env.DELIVERY_SOURCE_REF === 'refs/heads/development' ||
  process.env.GITHUB_REF === 'refs/heads/development'
const channel = development ? 'development' : 'production'
const mac = process.platform === 'darwin'
const win = process.platform === 'win32'
const platform = mac ? 'mac' : win ? 'win' : 'linux'
for (const target of ['mac', 'win', 'linux']) {
  if (flags.has('--' + target) && target !== platform)
    throw Error('Build native ' + target + ' installers on a ' + target + ' host.')
}
const release = resolve('src-tauri/target/release')
const app = join(release, 'bundle/macos/OutreachMaxx.app')
const binary = mac
  ? join(app, 'Contents/MacOS/outreachmaxx')
  : join(release, win ? 'outreachmaxx.exe' : 'outreachmaxx')
const runtime = mac ? join(app, 'Contents/Resources/runtime') : join(release, 'runtime')
const marker = resolve('.runtime/desktop/last-build')
const execute = (program, args, options = {}) =>
  execFileSync(program, args, { stdio: 'inherit', ...options })

function fingerprint() {
  const hash = createHash('sha256').update(channel + process.platform + process.arch)
  const leaf = (file) => hash.update(file).update(readFileSync(file))
  function visit(directory) {
    for (const name of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name)
    )) {
      if (['target', 'node_modules', 'gen', '.DS_Store', '.git'].includes(name.name)) continue
      const path = join(directory, name.name)
      if (name.isDirectory()) visit(path)
      else if (name.isFile()) leaf(path)
    }
  }
  for (const folder of ['src', 'src-tauri', 'native', 'resources', 'build', 'scripts/desktop'])
    visit(folder)
  for (const file of [
    'package.json',
    'package-lock.json',
    'scripts/build-reach.mjs',
    'scripts/stage-local-inference.mjs'
  ])
    leaf(file)
  for (const file of ['scripts/build-vault.mjs', 'scripts/build-platform.mjs'])
    if (existsSync(file)) leaf(file)
  if (existsSync('THIRD_PARTY_NOTICES.md')) leaf('THIRD_PARTY_NOTICES.md')
  return hash.digest('hex')
}

function requiredFiles() {
  const suffix = win ? '.exe' : ''
  return [
    binary,
    join(runtime, 'channel'),
    join(runtime, 'service/main/index.cjs'),
    join(runtime, 'node' + suffix),
    join(runtime, 'codex/bin/codex' + suffix),
    ...['reach', 'reach-evidence'].map((name) => join(runtime, 'reach', name + suffix)),
    ...(mac
      ? ['OutreachDirectoryKey', 'OutreachAppleAI'].map((name) => join(runtime, 'vault', name))
      : [])
  ]
}

function current() {
  return (
    existsSync(marker) &&
    requiredFiles().every((name) => existsSync(name)) &&
    readFileSync(join(runtime, 'channel'), 'utf8') === channel &&
    readFileSync(marker, 'utf8') === fingerprint()
  )
}

function verify() {
  for (const file of requiredFiles()) {
    if (!existsSync(file)) throw Error('Incomplete desktop build. Missing ' + file)
  }
  if (readFileSync(join(runtime, 'channel'), 'utf8') !== channel)
    throw Error('Desktop profile channel mismatch.')
  if (mac) {
    for (const file of readdirSync(join(runtime, 'vault'))) {
      const original = readFileSync(join('.runtime/desktop/runtime/vault', file))
      if (!original.equals(readFileSync(join(runtime, 'vault', file))))
        throw Error('Native helper changed while packaging.')
    }
    // Only sign the outer application locally. Never re-sign a credential
    // reader, a provider executable, or the other nested helpers.
    execute('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', app])
    execute('/usr/bin/codesign', ['--verify', '--strict', app])
  }
}

// Tauri's --no-sign builds the application first. Seal just the outer
// application before making its disk image so the copy on the disk image
// carries the same local signature and the exact same credential helpers.
function diskImage() {
  const base = join(release, 'bundle/dmg')
  mkdirSync(base, { recursive: true })
  const stage = mkdtempSync(join(base, '.stage-'))
  const version = JSON.parse(readFileSync('package.json', 'utf8')).version
  const output = join(
    base,
    'OutreachMaxx_' + version + '_' + process.arch + (development ? '_development' : '') + '.dmg'
  )
  try {
    const contents = join(stage, 'contents')
    const copy = join(contents, 'OutreachMaxx.app')
    const image = join(stage, 'image.dmg')
    mkdirSync(contents)
    execute('/usr/bin/ditto', [app, copy])
    execute('/usr/bin/codesign', ['--verify', '--strict', copy])
    symlinkSync('/Applications', join(contents, 'Applications'))
    execute('/usr/bin/hdiutil', [
      'create',
      '-quiet',
      '-fs',
      'HFS+',
      '-format',
      'UDZO',
      '-volname',
      'OutreachMaxx',
      '-srcfolder',
      contents,
      image
    ])
    execute('/usr/bin/hdiutil', ['verify', '-quiet', image])
    renameSync(image, output)
    console.log('Verified local disk image at ' + output)
  } finally {
    rmSync(stage, { force: true, recursive: true })
  }
}

function buildDesktop() {
  mkdirSync(resolve('.runtime/desktop'), { recursive: true })
  const cli = createRequire(import.meta.url).resolve('@tauri-apps/cli/tauri.js')
  const identifier = config.identifier + (development ? '.development' : '')
  const target = mac ? 'app' : flags.has('--installer') ? (win ? 'nsis' : 'deb,appimage') : ''
  const args = [
    'build',
    '--ci',
    '--no-sign',
    '--config',
    JSON.stringify({ identifier }),
    ...(target ? ['--bundles', target] : ['--no-bundle']),
    '--',
    '--locked'
  ]
  const env = {
    ...process.env,
    CARGO_TARGET_DIR: resolve('src-tauri/target'),
    CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS || String(Math.min(6, availableParallelism()))
  }
  for (let pass = 0; pass < 4; pass++) {
    const snapshot = fingerprint()
    execute(process.execPath, [
      'scripts/desktop/prepare.mjs',
      ...(development ? ['--development'] : [])
    ])
    execute(process.execPath, [cli, ...args], { env })
    verify()
    if (mac && flags.has('--installer') && fingerprint() === snapshot) diskImage()
    if (fingerprint() === snapshot) {
      writeFileSync(marker, snapshot, { mode: 0o600 })
      console.log('OutreachMaxx ' + channel + ' desktop ready at ' + (mac ? app : binary))
      return
    }
    console.log('Source changed while building. Refreshing the desktop package.')
  }
  throw Error('The source kept changing while packaging. Rebuild after editing.')
}

if ((!flags.has('--run') && !flags.has('--ensure')) || !current()) buildDesktop()
if (flags.has('--run')) {
  const args = []
  // Replace the launcher on POSIX. There should be no idle copy of Node
  // beside the service just to keep the desktop window open.
  if (!win && typeof process.execve === 'function')
    process.execve(binary, [binary, ...args], process.env)
  const child = spawnSync(binary, args, { stdio: 'inherit' })
  if (child.error) throw child.error
  process.exitCode = child.status ?? 1
}
