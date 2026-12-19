import { resourcesPath, app } from './platform'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

function helperPath(): string {
  return app.isPackaged
    ? join(resourcesPath(), 'vault', 'OutreachDirectoryKey')
    : join(app.getAppPath(), '.runtime', 'vault', 'OutreachDirectoryKey')
}

export function canSignDirectory(): boolean {
  return process.platform === 'darwin' && existsSync(helperPath())
}

// The renderer cannot request a signature or choose the origin, key, or token.
// No software fallback. Browsing and withdrawal don't require the signing key.
export async function directoryDevice(
  origin: string,
  proof?: { nonce: string; checksum: string }
): Promise<string> {
  if (!canSignDirectory())
    throw Error(
      'Sharing requires a hardware-backed signing key. You can still search and withdraw profiles.'
    )
  return new Promise((resolve, reject) => {
    const child = execFile(
      helperPath(),
      [proof ? 'sign' : 'public', origin],
      {
        env: { PATH: '/usr/bin:/bin', HOME: app.getPath('home') },
        timeout: 8000,
        maxBuffer: 512,
        encoding: 'utf8'
      },
      (error, output) => {
        if (error || !/^[A-Za-z0-9_-]+$/.test(output) || output.length !== (proof ? 86 : 87)) {
          reject(
            Error(
              error?.code === 2
                ? 'Sharing requires a hardware-backed signing key. Search and withdrawal are available.'
                : 'Could not access the signing key. Unlock your device and try again.'
            )
          )
        } else resolve(output)
      }
    )
    child.stdin?.on('error', () => {
      /* The exit callback reports a failed helper. */
    })
    child.stdin?.end(proof ? proof.nonce + '\n' + proof.checksum : '')
  })
}
