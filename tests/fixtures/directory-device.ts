// Only resolved by the test bundle. Production uses the native hardware key.
import { generateKeyPairSync, sign } from 'node:crypto'
const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
export function canSignDirectory(): boolean {
  return process.env.OUTREACH_TEST_NO_SIGNER !== '1'
}

export async function directoryDevice(
  origin: string,
  proof?: { nonce: string; checksum: string }
): Promise<string> {
  if (origin !== 'https://dev.outreachmaxx.org') throw Error('Unexpected directory origin')
  if (!proof) {
    const key = publicKey.export({ format: 'jwk' })
    return Buffer.concat([
      Buffer.from([4]),
      Buffer.from(key.x!, 'base64url'),
      Buffer.from(key.y!, 'base64url')
    ]).toString('base64url')
  }
  const data = ['OutreachMaxx directory v1', origin, 'publish', proof.nonce, proof.checksum].join(
    '\n'
  )
  return sign('sha256', Buffer.from(data), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString(
    'base64url'
  )
}
