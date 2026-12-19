import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { app } from './platform'
import { openProfileKey } from './profile-key'

const header = Buffer.from('OMX3')
let key: Buffer | undefined
function profileKey(): Buffer {
  return (key ??= openProfileKey(app.getPath('userData')))
}

// Preserve the existing public desktop's record format, including the AAD.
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
