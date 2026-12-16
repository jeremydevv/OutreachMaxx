import { app, safeStorage as system } from 'electron'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const header = Buffer.from('OMX3')
const protectedBackends = new Set(['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'])
let key: Buffer | undefined

function available(): boolean {
  if (!system.isEncryptionAvailable()) return false
  if (process.platform === 'linux') return protectedBackends.has(system.getSelectedStorageBackend())
  return process.platform === 'darwin' || process.platform === 'win32'
}

// The OS encrypts one random key per profile. Records have independent nonces
// and authentication tags. Never regenerate a missing key over existing data.
function profileKey(): Buffer {
  if (key) return key
  if (!available()) throw new Error('Unlock your system credential store to continue.')
  const directory = app.getPath('userData')
  const path = join(directory, 'profile-key.enc')
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  if (!existsSync(path)) {
    if (
      readdirSync(directory).some(
        (name) =>
          name.endsWith('.enc') || name === 'oauth-clients.json' || name === 'outreach.sqlite'
      )
    )
      throw new Error('The encryption key for this profile is missing.')
    const wrapped = system.encryptString(randomBytes(32).toString('base64'))
    writeFileSync(path, wrapped, { mode: 0o600, flag: 'wx', flush: true })
  }
  const secret = system.decryptString(readFileSync(path))
  const decoded = Buffer.from(secret, 'base64')
  if (decoded.length !== 32 || decoded.toString('base64') !== secret)
    throw new Error('The encryption key could not be opened.')
  return (key = decoded)
}

export const safeStorage = {
  isEncryptionAvailable(): boolean {
    try {
      profileKey()
      return true
    } catch {
      return false
    }
  },
  encryptString(value: string): Buffer {
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', profileKey(), nonce)
    cipher.setAAD(header)
    const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
    return Buffer.concat([header, nonce, cipher.getAuthTag(), body])
  },
  decryptString(value: Buffer): string {
    if (value.length < 32 || !value.subarray(0, 4).equals(header))
      throw new Error('Invalid encrypted record. The original is unchanged.')
    const decipher = createDecipheriv('aes-256-gcm', profileKey(), value.subarray(4, 16))
    decipher.setAAD(header)
    decipher.setAuthTag(value.subarray(16, 32))
    return Buffer.concat([decipher.update(value.subarray(32)), decipher.final()]).toString('utf8')
  }
}
