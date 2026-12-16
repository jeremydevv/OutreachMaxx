/* eslint-disable @typescript-eslint/explicit-function-return-type -- Node build hook. */
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(import.meta.dirname, '..')
const native = join(root, 'native', 'reach')
const build = join(root, '.runtime', 'build', 'reach-rust')
const destination = join(root, '.runtime', 'reach')
const triples = {
  'darwin-arm64': 'aarch64-apple-darwin',
  'darwin-x64': 'x86_64-apple-darwin',
  'win32-x64': 'x86_64-pc-windows-msvc',
  'win32-arm64': 'aarch64-pc-windows-msvc',
  'linux-x64': 'x86_64-unknown-linux-gnu',
  'linux-arm64': 'aarch64-unknown-linux-gnu'
}

export function buildReach(platform = process.platform, arch = process.arch) {
  const tuple = platform + '-' + arch
  if (!Object.hasOwn(triples, tuple)) throw new Error('Unsupported Reach target ' + tuple)
  const cross = platform !== process.platform || arch !== process.arch
  const target = cross ? ['--target', triples[tuple]] : []
  const ext = platform === 'win32' ? '.exe' : ''
  const go = 'reach' + ext
  const rust = 'reach-evidence' + ext
  const stage = join(root, '.runtime', 'build', 'stage-reach-' + process.pid)
  mkdirSync(stage, { recursive: true })
  try {
    execFileSync('cargo', ['build', '--release', '--locked', '--jobs', '3', ...target], {
      cwd: join(native, 'evidence'),
      stdio: 'inherit',
      env: {
        ...process.env,
        CARGO_TARGET_DIR: build,
        CARGO_ENCODED_RUSTFLAGS: [
          process.env.CARGO_ENCODED_RUSTFLAGS ??
            process.env.RUSTFLAGS?.trim().split(/\s+/).join('\x1f'),
          '--remap-path-prefix=' + homedir() + '=/build',
          '--remap-path-prefix=' + root + '=/src'
        ]
          .filter(Boolean)
          .join('\x1f')
      }
    })
    copyFileSync(join(build, cross ? triples[tuple] : '', 'release', rust), join(stage, rust))
    execFileSync(
      'go',
      [
        'build',
        '-mod=readonly',
        '-trimpath',
        '-buildvcs=false',
        '-ldflags=-s -w',
        '-o',
        join(stage, go),
        '.'
      ],
      {
        cwd: native,
        stdio: 'inherit',
        env: {
          ...process.env,
          CGO_ENABLED: '0',
          GOOS: platform === 'win32' ? 'windows' : platform,
          GOARCH: arch === 'x64' ? 'amd64' : arch
        }
      }
    )
    const targetOS = platform === 'darwin' ? 'mac' : platform === 'win32' ? 'win' : platform
    const dest = join(destination, targetOS + '-' + arch)
    mkdirSync(dest, { recursive: true })
    for (const file of [rust, go]) renameSync(join(stage, file), join(dest, file))
    console.log('Local Reach helpers ready for ' + tuple)
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) buildReach()
