/* eslint-disable @typescript-eslint/explicit-function-return-type -- Packaging runs under Node. */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync
} from 'node:fs'
import { join, resolve } from 'node:path'

// Pin the runtime and checksums together. No system Node, npm or shell is
// required at run time. Source: https://nodejs.org/dist/v24.24.0/SHASUMS256.txt
const version = 'v24.24.0'
const digests = {
  'darwin-arm64': 'a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14',
  'darwin-x64': '584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272',
  'linux-arm64': 'b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8',
  'linux-x64': 'dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937',
  'win-arm64': 'e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f',
  'win-x64': '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'
}

export function stageNode(destination) {
  const win = process.platform === 'win32'
  const target = (win ? 'win' : process.platform) + '-' + process.arch
  if (!digests[target]) throw Error('No verified service runtime for ' + target)
  const base = 'node-' + version + '-' + target
  const name = base + (win ? '.zip' : '.tar.gz')
  const cache = resolve('.runtime/desktop/cache')
  mkdirSync(cache, { recursive: true })
  const file = join(cache, name)
  const tmp = mkdtempSync(join(cache, 'extract-'))
  const valid = (path) =>
    existsSync(path) &&
    createHash('sha256').update(readFileSync(path)).digest('hex') === digests[target]
  try {
    if (!valid(file)) {
      const archive = join(tmp, name)
      execFileSync(
        win ? 'curl.exe' : 'curl',
        [
          '-q',
          '--fail',
          '--silent',
          '--show-error',
          '--proto',
          '=https',
          '--retry',
          '2',
          '--max-time',
          '240',
          'https://nodejs.org/dist/' + version + '/' + name,
          '-o',
          archive
        ],
        { stdio: 'inherit' }
      )
      if (!valid(archive)) throw Error('Service runtime checksum mismatch.')
      renameSync(archive, file)
    }
    const executable = win ? 'node.exe' : 'bin/node'
    execFileSync('tar', ['-xf', file, '-C', tmp, base + '/' + executable, base + '/LICENSE'])
    mkdirSync(destination, { recursive: true })
    const targetPath = join(destination, win ? 'node.exe' : 'node')
    copyFileSync(join(tmp, base, executable), targetPath)
    copyFileSync(join(tmp, base, 'LICENSE'), join(destination, 'NODE-LICENSE'))
    chmodSync(targetPath, 0o755)
    if (execFileSync(targetPath, ['--version'], { encoding: 'utf8' }).trim() !== version)
      throw Error('Unexpected service runtime version.')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}
