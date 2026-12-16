// Only substituted by the test bundler. Never loaded by the production application.
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto'
const key = createHash('sha256').update(process.env.OUTREACH_TEST_STATE!).digest()
export const safeStorage = {
  isEncryptionAvailable: (): boolean => true,
  encryptString(value: string): Buffer {
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, nonce)
    const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
    return Buffer.concat([nonce, cipher.getAuthTag(), body])
  },
  decryptString(value: Buffer): string {
    const cipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12))
    cipher.setAuthTag(value.subarray(12, 28))
    return Buffer.concat([cipher.update(value.subarray(28)), cipher.final()]).toString('utf8')
  }
}
