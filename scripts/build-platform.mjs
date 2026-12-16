/* eslint-disable @typescript-eslint/explicit-function-return-type -- Native Node.js build hook. */
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function buildPlatform(platform = process.platform, arch = process.arch) {
  if (platform !== 'darwin') return
  if (process.platform !== platform || !['arm64', 'x64'].includes(arch))
    throw new Error('Use the macOS SDK to build the Apple platform helpers.')
  const destination = resolve('.runtime', 'vault')
  mkdirSync(destination, { recursive: true })
  for (const name of ['OutreachDirectoryKey', 'OutreachAppleAI']) {
    execFileSync(
      'xcrun',
      [
        'swiftc',
        '-O',
        ...(name === 'OutreachAppleAI' ? ['-parse-as-library'] : []),
        '-target',
        (arch === 'arm64' ? 'arm64' : 'x86_64') + '-apple-macos13.0',
        'native/' + name + '.swift',
        '-o',
        resolve(destination, name)
      ],
      { stdio: 'inherit' }
    )
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) buildPlatform()
