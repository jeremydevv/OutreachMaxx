import type { Contact } from './model'

type Identity = Pick<Contact, 'name' | 'email'>
const normal = (value: string): string => value.normalize('NFKC').trim().toLowerCase()
export function addressKey(p: Pick<Identity, 'email'>): string {
  return normal(p.email)
}

// Keep the original identity even after an address correction. This digest is a local
// deduplication key, not an anonymous identifier and never a reason to trust a record.
export async function contactFingerprint(person: Identity): Promise<string> {
  const words = normal(person.name)
    .replace(/^(?:prof|dr|professor)\.?\s+/, '')
    .split(/\s+/)
  const key = JSON.stringify([words[0], words.length > 1 ? words.at(-1) : '', addressKey(person)])
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  return Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, '0')).join('')
}

export function onlyNewContacts(known: Contact[], incoming: Contact[]): Contact[] {
  const fingerprints = new Set(known.map((c) => c.fingerprint).filter(Boolean))
  const addresses = new Set(
    known.flatMap((c) => [
      addressKey(c),
      normal(c.otherEmail || ''),
      ...(c.id.includes('@') ? [normal(c.id)] : [])
    ])
  )
  const ids = new Set(known.map((c) => c.id))
  return incoming.filter((person) => {
    const address = addressKey(person)
    if (
      !address ||
      addresses.has(address) ||
      ids.has(person.id) ||
      (person.fingerprint && fingerprints.has(person.fingerprint))
    )
      return false
    addresses.add(address)
    ids.add(person.id)
    if (person.fingerprint) fingerprints.add(person.fingerprint)
    return true
  })
}
