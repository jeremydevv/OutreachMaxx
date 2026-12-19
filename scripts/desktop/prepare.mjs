/* eslint-disable @typescript-eslint/explicit-function-return-type -- Node build scripts. */
import { execFileSync, spawnSync } from 'node:child_process'
import { buildPlatform } from '../build-platform.mjs'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { join, resolve } from 'node:path'
import { buildReach } from '../build-reach.mjs'
import { stageLocalInference } from '../stage-local-inference.mjs'
import { stageNode } from './node.mjs'
import { bundleRenderer, bundleService } from './bundle.mjs'

const root = resolve(import.meta.dirname, '../..')
process.chdir(root)
const development =
  process.argv.includes('--development') ||
  process.env.OUTREACH_BUILD_CHANNEL === 'development' ||
  process.env.DELIVERY_SOURCE_REF === 'refs/heads/development' ||
  process.env.GITHUB_REF === 'refs/heads/development'
const dir = resolve('.runtime/desktop')
const os =
  process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : process.platform
const target = os + '-' + process.arch
const triples = {
  'mac-arm64': 'aarch64-apple-darwin',
  'mac-x64': 'x86_64-apple-darwin',
  'linux-arm64': 'aarch64-unknown-linux-musl',
  'linux-x64': 'x86_64-unknown-linux-musl',
  'win-arm64': 'aarch64-pc-windows-msvc',
  'win-x64': 'x86_64-pc-windows-msvc'
}

function stageResources(stage) {
  buildReach()
  stageLocalInference()
  buildPlatform()
  stageNode(stage)
  function copy(from, to = from) {
    cpSync(from, join(stage, to), { recursive: true, dereference: true })
  }
  copy('resources/licenses')
  const notices = 'resources/licenses/'
  copy('src/renderer/src/spaces/catalog/Hipo-LICENSE.txt', notices + 'Hipo-LICENSE.txt')
  for (const [module, name] of [
    ['@tanstack/react-virtual', 'TanStack-React-Virtual'],
    ['@tanstack/virtual-core', 'TanStack-Virtual-Core'],
    ['pdf-parse', 'PDF-Parse']
  ])
    copy('node_modules/' + module + '/LICENSE', notices + name + '.txt')
  for (const label of ['APACHE-2.0', 'MIT'])
    copy('node_modules/@tauri-apps/api/LICENSE-' + label, notices + 'Tauri-API-' + label + '.txt')
  copy('THIRD_PARTY_NOTICES.md', notices + 'THIRD_PARTY_NOTICES.md')
  copy('.runtime/reach/' + target, 'reach')
  if (os === 'mac') {
    for (const name of ['OutreachDirectoryKey', 'OutreachAppleAI']) {
      // Swift's Intel linker can leave these just-built public helpers
      // unsigned. Seal them once before copying. Never replace a signature.
      const source = join('.runtime/vault', name)
      const codesign = '/usr/bin/codesign'
      if (
        process.arch === 'x64' &&
        spawnSync(codesign, ['--display', source], { stdio: 'ignore' }).status !== 0
      ) {
        execFileSync(codesign, ['--sign', '-', '--timestamp=none', source])
      }
      execFileSync(codesign, ['--verify', '--strict', source])
      copy(source, 'vault/' + name)
    }
  }
  if (existsSync('.runtime/inference/' + target)) copy('.runtime/inference/' + target, 'inference')
  // Only app-server is used on stdio. Skip code execution, voice and shell tools.
  const codex = os === 'win' ? 'codex.exe' : 'codex'
  copy(
    join(
      'node_modules/@openai/codex-' + process.platform + '-' + process.arch,
      'vendor',
      triples[target],
      'bin',
      codex
    ),
    join('codex', 'bin', codex)
  )
  for (const file of ['index.cjs', 'pdf.worker.mjs']) {
    copy('node_modules/pdf-parse/dist/pdf-parse/cjs/' + file, 'node_modules/pdf-parse/' + file)
  }
  writeFileSync(
    join(stage, 'node_modules/pdf-parse/package.json'),
    JSON.stringify({
      name: 'pdf-parse',
      main: './index.cjs',
      exports: './index.cjs'
    })
  )
  const native = ['canvas', 'keyring']
  const suffix =
    '-' +
    process.platform +
    '-' +
    process.arch +
    (os === 'linux' ? '-gnu' : os === 'win' ? '-msvc' : '')
  for (const binding of native) {
    const module = 'node_modules/@napi-rs/' + binding
    copy(module)
    copy(module + suffix)
  }
  writeFileSync(join(stage, 'channel'), development ? 'development' : 'production')
}

mkdirSync(dir, { recursive: true, mode: 0o700 })
const stage = mkdtempSync(join(dir, 'stage-'))
try {
  // Publish only complete inputs, from an explicit allowlist. Neither user data,
  // model weights nor any arbitrary file in .runtime is part of the bundle.
  const destination = join(stage, 'runtime')
  const clients = development
    ? {}
    : {
        gmail: process.env.OUTREACH_PUBLIC_GMAIL_ID || '',
        outlook: process.env.OUTREACH_PUBLIC_OUTLOOK_ID || ''
      }
  if (clients.outlook && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(clients.outlook))
    throw Error('Invalid Outlook public client ID')
  if (clients.gmail && !/^[a-zA-Z0-9_-]{1,240}\.apps\.googleusercontent\.com$/.test(clients.gmail))
    throw Error('Invalid Google public client ID')
  if (process.env.GITHUB_REF_TYPE === 'tag' && !development && (!clients.gmail || !clients.outlook))
    throw Error('Release requires both public desktop IDs')
  await bundleService({ destination, development, clients })
  await bundleRenderer({ destination: join(stage, 'web') })
  stageResources(destination)
  for (const name of ['runtime', 'web']) {
    const prev = join(dir, name)
    if (existsSync(prev)) renameSync(prev, join(stage, name + '.previous'))
    renameSync(join(stage, name), prev)
  }
  console.log(
    'Desktop resources ready for ' + target + (development ? ' (development)' : ' (release)')
  )
} finally {
  rmSync(stage, { recursive: true, force: true })
}
