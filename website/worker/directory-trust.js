import { digest, random } from './auth.js'
import { exact } from './faculty-source.js'

const bytes = new TextEncoder()
const proofPattern = /^[A-Za-z0-9_-]{43}$/
const decode = (value, size) => {
  if (
    typeof value !== 'string' ||
    value.length !== Math.ceil((size * 4) / 3) ||
    !/^[A-Za-z0-9_-]+$/.test(value)
  )
    return null
  const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/'))
  const canonical = btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
  if (value !== canonical || binary.length !== size) return null
  return Uint8Array.from(binary, (c) => c.charCodeAt(0))
}
const denied = (reason, status = 403) => ({ reason, status })
export const isHeld = (db, owner, device, now) =>
  db
    .prepare('SELECT 1 FROM directory_holds WHERE subject IN (?,?) AND expires>? LIMIT 1')
    .bind(owner, device, now)
    .first()

// Record only pseudonyms and coarse reasons. Never blame a device until its
// signature is valid. A forged public key must not let someone ban a victim.
export async function signal(ctx, reason, device = null) {
  const { db, owner, now } = ctx
  const until = now + 86400
  const autoHold = (column, id) =>
    db
      .prepare(
        'INSERT INTO directory_holds(subject,reason,expires) SELECT ?,?,? WHERE ' +
          '(SELECT COUNT(*) FROM directory_events WHERE ' +
          column +
          '=? AND at>=?)>=5 ' +
          'ON CONFLICT(subject) DO UPDATE SET expires=MAX(expires,excluded.expires)'
      )
      .bind(id, 'repeated-rejections', until, id, now - 600)
  await db.batch([
    db
      .prepare('INSERT INTO directory_events(owner,device,reason,at) VALUES(?,?,?,?)')
      .bind(owner, device, reason, now),
    autoHold('owner', owner),
    ...(device ? [autoHold('device', device)] : [])
  ])
}

async function readKey(publicKey) {
  const data = decode(publicKey, 65)
  if (data?.[0] !== 4) return
  try {
    return await crypto.subtle.importKey(
      'raw',
      data,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    )
  } catch {
    return
  }
}

const ticket = (ctx, device, nonce, checksum) =>
  ctx.hash('challenge', [ctx.origin, 'publish', ctx.session, ctx.owner, device, nonce, checksum])

export async function challenge(ctx, input) {
  if (
    !exact(input, ['publicKey', 'checksum']) ||
    !decode(input.checksum, 32) ||
    !(await readKey(input.publicKey))
  )
    return denied('invalid_challenge', 400)
  const { db, owner, hash, now } = ctx
  const device = await hash('device', input.publicKey)
  if (await isHeld(db, owner, device, now)) return denied('sharing_paused', 429)
  const nonce = random()
  const id = await ticket(ctx, device, nonce, input.checksum)
  await db.batch([
    db.prepare('DELETE FROM directory_challenges WHERE expires<=?').bind(now),
    db
      .prepare('DELETE FROM directory_devices WHERE last_seen<=? AND owner=?')
      .bind(now - 180 * 86400, owner),
    db.prepare('INSERT INTO directory_challenges(id,expires) VALUES(?,?)').bind(id, now + 90)
  ])
  return { nonce }
}

export async function authorize(ctx, request, raw) {
  const { db, owner, hash, now, origin } = ctx
  const publicKey = request.headers.get('X-Directory-Key')
  const nonce = request.headers.get('X-Directory-Nonce')
  const signature = decode(request.headers.get('X-Directory-Signature'), 64)
  const key = await readKey(publicKey)
  if (!signature || !key || !proofPattern.test(nonce || '')) {
    await signal(ctx, 'missing-proof')
    return denied('proof_required')
  }
  const checksum = await digest(raw)
  const message = ['OutreachMaxx directory v1', origin, 'publish', nonce, checksum].join('\n')
  const verified = await crypto.subtle
    .verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signature, bytes.encode(message))
    .catch(() => false)
  if (!verified) {
    await signal(ctx, 'invalid-signature')
    return denied('invalid_proof')
  }
  const device = await hash('device', publicKey)
  const id = await ticket(ctx, device, nonce, checksum)
  // Atomic consumption also binds this proof to the exact desktop session.
  const used = await db
    .prepare('DELETE FROM directory_challenges WHERE id=? AND expires>? RETURNING id')
    .bind(id, now)
    .first()
  if (!used) {
    // A replay could have been sent from another session. Blame only the caller.
    await signal(ctx, 'expired-or-reused-proof')
    return denied('expired_proof', 409)
  }
  if (await isHeld(db, owner, device, now)) return denied('sharing_paused', 429)
  // Pin the first key per account. Neither account changes nor reinstalling
  // the app can silently replace the enrolled key. Recovery is operator-only.
  // Check the shared-device account cap in the same write. A fourth account
  // cannot displace or lock out any of the original three by registering once.
  const pin = await db
    .prepare(
      'INSERT INTO directory_devices(owner,device,enrolled,last_seen) SELECT ?,?,?,? WHERE ' +
        'EXISTS(SELECT 1 FROM directory_devices WHERE owner=? AND device=? AND last_seen>=?) OR ' +
        '(SELECT COUNT(*) FROM directory_devices WHERE device=? AND last_seen>=?)<3 ' +
        'ON CONFLICT(owner) DO UPDATE SET last_seen=excluded.last_seen ' +
        'WHERE directory_devices.device=excluded.device RETURNING owner'
    )
    .bind(owner, device, now, now, owner, device, now - 86400 * 30, device, now - 86400 * 30)
    .first()
  if (!pin) {
    const prior = await db
      .prepare('SELECT device FROM directory_devices WHERE owner=?')
      .bind(owner)
      .first()
    if (prior && prior.device !== device) {
      await signal(ctx, 'key-change', device)
      return denied('device_mismatch', 409)
    }
    await signal(ctx, 'account-cluster', device)
    return denied('sharing_paused', 429)
  }
  return { device }
}
