// Only the Electron fixture bundle uses this module. Keep the actual mail
// registration, identity checks and one-use review tokens on both paths.
import { prepareMail as register } from '../../src/main/spaces-store'
export * from '../../src/main/spaces-store'

export async function prepareMail(entries) {
  const pending = globalThis.pendingReview
  if (!pending) return register(entries)
  pending.recipients.push(entries.map((entry) => entry.person.email))
  if (pending.recipients.length === 1) await pending.gate.promise
  const tokens = await register(entries)
  pending.completed.push(entries.length)
  return tokens
}
