import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto'
import { canSignDirectory, directoryDevice } from './directory-device'
import { accountOrigin, developmentBuild } from './browser-handoff'
import { shell } from 'electron'
import { readCredentials, updateCredentials, type CredentialRecord } from './credentials'
import { publicSource, text, emailAddress } from './outreach-domain'
import { withSpaceStore } from './desk-service'
import { evidenceFor } from './spaces-store'
import type {
  DirectoryAccess,
  DirectoryAction,
  DirectoryResult,
  DirectoryItem
} from '../preload/spaces'

// Only the development service has storage and moderation for shared profiles.
export function directoryAccess(): DirectoryAccess | undefined {
  if (!developmentBuild()) return
  return canSignDirectory() ? 'publish' : 'search'
}

// Consent belongs to the encrypted OutreachMaxx sign-in, never a sender account.
// Replacing that sign-in or changing these terms requires a new decision.
const revision = 'catalog-2026-12-16'
type Member = NonNullable<CredentialRecord['account']>
function status(member: Member, access: DirectoryAccess): DirectoryResult {
  const canSign = access === 'publish'
  const enabled = member.catalog?.revision === revision
  const device = enabled && canSign ? member.catalog?.device : undefined
  return {
    items: [],
    access: {
      revision,
      enabled,
      canSign,
      ...(device ? { device: device.slice(0, 12).toUpperCase() } : {})
    }
  }
}
function deviceId(key: string): string {
  return createHash('sha256').update(key).digest('hex')
}
async function confirmDevice(origin: string): Promise<string> {
  const id = await directoryDevice(origin)
  const key = Buffer.from(id, 'base64url')
  if (key.length !== 65 || key[0] !== 4) throw Error('Invalid device key.')
  const nonce = randomBytes(32).toString('base64url')
  const checksum = createHash('sha256')
    .update('OutreachMaxx local device check')
    .digest('base64url')
  const signature = await directoryDevice(origin, { nonce, checksum })
  const data = Buffer.from(
    ['OutreachMaxx directory v1', origin, 'publish', nonce, checksum].join('\n')
  )
  const publicKey = createPublicKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: key.subarray(1, 33).toString('base64url'),
      y: key.subarray(33).toString('base64url')
    }
  })
  if (
    !verify(
      'sha256',
      data,
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url')
    )
  )
    throw Error('Could not verify the signing key. Try again on this Mac.')
  return deviceId(id)
}

function academic(value: string): string {
  const url = new URL(publicSource(value))
  if (url.search || url.hash || url.href.length > 800 || url.href.includes('@'))
    throw Error('Choose a public university link without private parameters.')
  return url.href
}
export async function sharedDirectory(input: DirectoryAction): Promise<DirectoryResult> {
  // A saved consent is never a capability. Check the running build before any
  // account access, external navigation or catalog request.
  const access = directoryAccess()
  if (!access) throw Error('The shared directory is unavailable.')
  if (input?.action === 'policy') {
    if (input.page !== 'privacy' && input.page !== 'terms') throw Error('Choose a policy.')
    await shell.openExternal(new URL('/' + input.page, accountOrigin()).href)
    return { items: [] }
  }
  if (
    !input ||
    !['access', 'enable', 'disable', 'mine', 'publish', 'search', 'withdraw'].includes(input.action)
  )
    throw Error('Choose a directory action.')
  if (
    access !== 'publish' &&
    (input.action === 'publish' || (input.action === 'enable' && input.device))
  )
    throw Error('Sharing requires a hardware-backed signing key.')
  const { account } = await readCredentials()
  const origin = accountOrigin()
  if (!account || account.origin !== origin || account.expires * 1000 <= Date.now())
    throw Error('Sign in to OutreachMaxx to use the shared catalog.')
  if (input.action === 'access') return status(account, access)
  if (input.action === 'enable' || input.action === 'disable') {
    if (
      input.action === 'enable' &&
      (input.revision !== revision || input.accepted !== true || typeof input.device !== 'boolean')
    )
      throw Error('Review and accept the current catalog terms first.')
    const device =
      input.action === 'enable' && input.device ? await confirmDevice(origin) : undefined
    return updateCredentials((record) => {
      const saved = record.account
      if (
        !saved ||
        saved.token !== account.token ||
        saved.origin !== origin ||
        saved.expires * 1000 <= Date.now()
      )
        throw Error('Your sign-in changed. Sign in again to review catalog access.')
      if (input.action === 'disable') delete saved.catalog
      else saved.catalog = { revision, acceptedAt: Date.now(), device }
      return status(saved, access)
    })
  }
  // Allow existing members to view or withdraw their contributions at any time.
  if (
    (input.action === 'publish' || input.action === 'search') &&
    account.catalog?.revision !== revision
  )
    throw Error('Enable the shared catalog in Settings before searching or sharing.')
  if (input.action === 'publish' && !account.catalog?.device)
    throw Error('Verify this Mac in Settings before sharing profiles.')
  let payload: Record<string, unknown> = {}
  if (input.action === 'publish') {
    if (!Array.isArray(input.people) || !input.people.length || input.people.length > 5)
      throw Error('Choose up to five verified faculty profiles.')
    payload.people = await withSpaceStore((store) =>
      input.people.map((who) => {
        const { name, email, website, role, org } = evidenceFor(store, who)
        // Project, goals, notes, correspondence, files and ranking never leave the device.
        return { name, email, website: academic(website), role, org }
      })
    )
  } else if (input.action === 'search') {
    const query = text(input.query, 'public search terms', 100)
    if (
      /[@\r\n]|:\/\//.test(query) ||
      query.length < 3 ||
      !Number.isInteger(input.limit) ||
      input.limit < 1 ||
      input.limit > 20
    )
      throw Error('Use a public topic or institution name.')
    payload = { query, limit: input.limit }
  } else if (input.action === 'withdraw') {
    if (
      !Array.isArray(input.ids) ||
      !input.ids.length ||
      input.ids.length > 20 ||
      !input.ids.every((id) => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id))
    )
      throw Error('Select a contribution to withdraw.')
    payload.ids = input.ids
  }
  const body = JSON.stringify(payload)
  const headers: Record<string, string> = {
    Authorization: 'Bearer ' + account.token,
    'Content-Type': 'application/json',
    Origin: origin
  }
  async function post(action: string, data: string): Promise<Response> {
    const result = await fetch(origin + '/api/directory/' + action, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(35000),
      headers,
      body: data
    })
    if ([401, 403, 409, 429].includes(result.status)) {
      const { error } = (await result.json().catch(() => ({ error: '' }))) as { error: string }
      if (error === 'device_mismatch')
        throw Error(
          'This account shares from another device. Use that device or contact support to replace the key.'
        )
      if (error === 'sharing_paused')
        throw Error('Sharing is paused for review. You can still search or withdraw contributions.')
      if (result.status === 429) throw Error('Directory limit reached. Try again later.')
      if (['proof_required', 'invalid_proof', 'expired_proof'].includes(error))
        throw Error('This submission could not be verified. Review the profiles and try again.')
      throw Error('Sign in to OutreachMaxx again to use the shared catalog.')
    }
    return result
  }
  if (input.action === 'publish') {
    const checksum = createHash('sha256').update(body).digest('base64url')
    const publicKey = await directoryDevice(origin)
    if (deviceId(publicKey) !== account.catalog?.device)
      throw Error('Your device key changed. Verify this Mac in Settings.')
    const response = await post('challenge', JSON.stringify({ publicKey, checksum }))
    if (!response.ok) throw Error('Could not start device verification. Try again later.')
    const { nonce } = (await response.json()) as { nonce?: unknown }
    if (typeof nonce !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(nonce))
      throw Error('Invalid verification request.')
    headers['X-Directory-Key'] = publicKey
    headers['X-Directory-Nonce'] = nonce
    headers['X-Directory-Signature'] = await directoryDevice(origin, { nonce, checksum })
  }
  if (input.action === 'publish' || input.action === 'search') {
    const latest = (await readCredentials()).account
    if (
      !latest ||
      latest.token !== account.token ||
      latest.catalog?.revision !== revision ||
      latest.catalog.device !== account.catalog?.device ||
      latest.expires * 1000 <= Date.now()
    )
      throw Error('Catalog access changed. Review your settings before continuing.')
  }
  const response = await post(input.action, body)
  if (response.status === 400)
    throw Error(
      input.action === 'search'
        ? 'Use up to eight specific topic, name or institution keywords.'
        : 'Check the published name, campus email and university link.'
    )
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
    throw Error('The shared catalog is unavailable. Your local contacts are unchanged.')
  const data = (await response.json()) as DirectoryResult
  if (!Array.isArray(data.items) || data.items.length > 100)
    throw Error('The directory returned an invalid list.')
  const items = data.items.map((r): DirectoryItem => {
    if (!/^[a-f0-9]{64}$/.test(r.id)) throw Error('Invalid record.')
    if (
      !['published', 'pending', 'paused'].includes(r.review) ||
      (input.action === 'search' && r.review !== 'published')
    )
      throw Error('This profile has not been reviewed.')
    return {
      id: r.id,
      review: r.review,
      email: emailAddress(r.email),
      website: academic(r.website),
      name: text(r.name, 'name', 140),
      role: text(r.role, 'role', 100),
      org: text(r.org, 'organization', 160),
      area: text(r.area || '', 'topic', 340, false),
      checkedAt: text(r.checkedAt, 'date', 35)
    }
  })
  return { items, rejected: Number.isSafeInteger(data.rejected) ? data.rejected : 0 }
}
