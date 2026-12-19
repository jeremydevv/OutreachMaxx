import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Entry } from '@napi-rs/keyring'

const service = 'org.outreachmaxx.desktop.profile'
const missing =
  'The encryption key for this profile is missing or unavailable. Your files are unchanged.'

function entry(id: string): Entry {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id))
    throw Error(missing)
  // A session-only kernel key can disappear across boots. Require Secret
  // Service on Linux, Keychain on macOS, or Credential Manager on Windows.
  if (!['darwin', 'win32', 'linux'].includes(process.platform)) throw Error(missing)
  return new Entry(service, id, { linux: { store: 'secret-service' } })
}

function decode(encoded: string | null): Buffer {
  if (!encoded) throw Error(missing)
  const key = Buffer.from(encoded, 'base64')
  if (key.length !== 32 || key.toString('base64') !== encoded) throw Error(missing)
  return key
}
function verifier(key: Buffer): string {
  return createHash('sha256').update(service).update(key).digest('hex')
}

// Only the optional one-time importer runs in the original desktop host.
// The native service never reads an Electron key from argv, stdin or an
// environment variable. The public marker is useless without its OS entry.
export function openProfileKey(directory: string, unwrap?: (wrapped: Buffer) => string): Buffer {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const marker = join(directory, 'profile-key.native.json')
  const legacy = join(directory, 'profile-key.enc')
  if (existsSync(marker)) {
    const file = lstatSync(marker)
    if (!file.isFile() || file.size > 512) throw Error(missing)
    const { id, check, version } = JSON.parse(readFileSync(marker, 'utf8'))
    if (version !== 1 || typeof id !== 'string' || typeof check !== 'string') throw Error(missing)
    const key = decode(entry(id).getPassword())
    if (verifier(key) !== check) throw Error(missing)
    return key
  }
  let key: Buffer
  if (existsSync(legacy)) {
    if (!unwrap) throw Error('Use the profile importer to unlock this existing desktop workspace.')
    const file = lstatSync(legacy)
    if (!file.isFile() || file.size > 16384) throw Error(missing)
    key = decode(unwrap(readFileSync(legacy)))
  } else {
    if (
      unwrap ||
      readdirSync(directory).some(
        (name) =>
          name.endsWith('.enc') ||
          name === 'oauth-clients.json' ||
          name.startsWith('outreach.sqlite')
      )
    )
      throw Error(missing)
    key = randomBytes(32)
  }
  const id = randomUUID()
  const item = entry(id)
  if (item.getPassword() !== null) throw Error(missing)
  item.setPassword(key.toString('base64'))
  if (!decode(item.getPassword()).equals(key)) throw Error(missing)
  // Publish last, using an exclusive create. Never replace another process's
  // key or the original encrypted envelope, even if an import was interrupted.
  writeFileSync(marker, JSON.stringify({ version: 1, id, check: verifier(key) }), {
    mode: 0o600,
    flag: 'wx',
    flush: true
  })
  return key
}
