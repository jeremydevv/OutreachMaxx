/* eslint-disable @typescript-eslint/explicit-function-return-type -- Native Node.js script. */
// The inference engine is an app resource. The desktop downloads weights only.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const build = 'b13358'
const macDigest = '284cb96e84cfe0102c3d47f0f28fca7098fb5c35aa320a63e8f349e44d2a332f'
const linuxDigest = 'ac97406113e0873a4d74eca2281ec3915c3055c3de03502e292db72653173821'
const macFiles = [
  'llama-server',
  'libllama-server-impl.dylib',
  'LICENSE',
  ...[
    'llama-common',
    'llama',
    'mtmd',
    'ggml',
    'ggml-cpu',
    'ggml-base',
    'ggml-metal',
    'ggml-blas',
    'ggml-rpc'
  ].map((name) => 'lib' + name + '.1.dylib')
]
const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
export function stageLocalInference(platform = process.platform, arch = process.arch) {
  const linux = platform === 'linux' && arch === 'x64'
  if (!linux && (platform !== 'darwin' || arch !== 'arm64')) return
  const digest = linux ? linuxDigest : macDigest
  const archive = 'llama-' + build + '-bin-' + (linux ? 'ubuntu-x64' : 'macos-arm64') + '.tar.gz'
  const root = resolve('.runtime/inference')
  const destination = join(root, linux ? 'linux-x64' : 'mac-arm64')
  mkdirSync(root, { recursive: true })
  const cache = join(root, archive)
  if (!existsSync(cache) || hash(cache) !== digest) {
    const tmp = cache + '.' + process.pid
    try {
      execFileSync(
        '/usr/bin/curl',
        [
          '-q',
          '-fsSL',
          '--proto',
          '=https',
          '--proto-redir',
          '=https',
          '--retry',
          '2',
          '--max-time',
          '180',
          'https://github.com/ggml-org/llama.cpp/releases/download/' + build + '/' + archive,
          '-o',
          tmp
        ],
        { stdio: 'inherit' }
      )
      if (hash(tmp) !== digest)
        throw Error('The local inference engine download failed verification.')
      renameSync(tmp, cache)
    } finally {
      rmSync(tmp, { force: true })
    }
  }
  const work = mkdtempSync(join(root, 'stage-'))
  try {
    execFileSync('/usr/bin/tar', ['-xzf', cache, '-C', work])
    const source = join(work, 'llama-' + build)
    const files = linux
      ? [
          'llama-server',
          'LICENSE',
          'libllama-server-impl.so',
          'libggml-rpc.so',
          ...['llama', 'llama-common', 'mtmd', 'ggml', 'ggml-base'].map(
            (name) => 'lib' + name + '.so.1'
          ),
          ...readdirSync(source).filter((file) => /^libggml-cpu-[a-z0-9]+\.so$/.test(file))
        ]
      : macFiles
    const staging = join(work, 'app')
    mkdirSync(staging)
    for (const file of files) copyFileSync(join(source, file), join(staging, file))
    writeFileSync(join(staging, 'release.txt'), build + '\n' + digest + '\n')
    if (
      existsSync(destination) &&
      readdirSync(destination).length === files.length + 1 &&
      existsSync(join(destination, 'release.txt')) &&
      hash(join(destination, 'release.txt')) === hash(join(staging, 'release.txt')) &&
      files.every(
        (file) =>
          existsSync(join(destination, file)) &&
          hash(join(destination, file)) === hash(join(staging, file))
      )
    )
      return
    rmSync(destination, { recursive: true, force: true })
    renameSync(staging, destination)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  stageLocalInference()
