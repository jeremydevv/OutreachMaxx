import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { stageLocalInference } from './stage-local-inference.mjs'
import { buildReach } from './build-reach.mjs'
import { buildPlatform } from './build-platform.mjs'
// electron-builder loads this JavaScript hook directly; TypeScript return annotations are unavailable.
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export default async function stageCodex(context) {
  const arch = { 0: 'ia32', 1: 'x64', 3: 'arm64' }[context.arch]
  const platform = context.electronPlatformName
  const triples = {
    'darwin-arm64': 'aarch64-apple-darwin',
    'darwin-x64': 'x86_64-apple-darwin',
    'linux-arm64': 'aarch64-unknown-linux-musl',
    'linux-x64': 'x86_64-unknown-linux-musl',
    'win32-arm64': 'aarch64-pc-windows-msvc',
    'win32-x64': 'x86_64-pc-windows-msvc'
  }
  buildPlatform(platform, arch)
  buildReach(platform, arch)
  stageLocalInference(platform, arch)
  const target = platform + '-' + arch
  const source = join(
    context.packager.info.appDir,
    'node_modules',
    '@openai',
    'codex-' + target,
    'vendor',
    triples[target] || 'unsupported'
  )
  if (!existsSync(source))
    throw new Error(
      'Missing pinned Codex runtime for ' +
        target +
        '. Install the matching @openai/codex native package before packaging. No runtime substitution is permitted.'
    )
  const destination = join(context.packager.info.appDir, '.runtime', 'codex')
  rmSync(destination, { recursive: true, force: true })
  // Only the app-server executable is used. Leave voice, code-mode,
  // shell search and unrelated native helpers out of the application.
  const binary = platform === 'win32' ? 'codex.exe' : 'codex'
  mkdirSync(join(destination, 'bin'), { recursive: true })
  copyFileSync(join(source, 'bin', binary), join(destination, 'bin', binary))
}
