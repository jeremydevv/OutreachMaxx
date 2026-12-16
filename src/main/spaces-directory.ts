import { createHash } from 'node:crypto'
import { canSignDirectory, directoryDevice } from './directory-device'
import { accountOrigin, developmentBuild } from './browser-handoff'
import { readCredentials } from './credentials'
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

function academic(value: string): string {
  const url = new URL(publicSource(value))
  if (url.search || url.hash || url.href.length > 800 || url.href.includes('@'))
    throw Error('Choose a public university link without private parameters.')
  return url.href
}
export async function sharedDirectory(input: DirectoryAction): Promise<DirectoryResult> {
  if (!input || !['mine', 'publish', 'search', 'withdraw'].includes(input.action))
    throw Error('Choose a directory action.')
  const access = directoryAccess()
  if (!access) throw Error('The shared directory is unavailable.')
  if (input.action === 'publish' && access !== 'publish')
    throw Error('Sharing requires a hardware-backed signing key.')
  const { account } = await readCredentials()
  const origin = accountOrigin()
  if (!account || account.origin !== origin || account.expires * 1000 <= Date.now())
    throw Error('Sign in to OutreachMaxx to use the shared directory.')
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
      throw Error('Sign in to OutreachMaxx again to use the shared directory.')
    }
    return result
  }
  if (input.action === 'publish') {
    const checksum = createHash('sha256').update(body).digest('base64url')
    const publicKey = await directoryDevice(origin)
    const response = await post('challenge', JSON.stringify({ publicKey, checksum }))
    if (!response.ok) throw Error('Could not start device verification. Try again later.')
    const { nonce } = (await response.json()) as { nonce?: unknown }
    if (typeof nonce !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(nonce))
      throw Error('Invalid verification request.')
    headers['X-Directory-Key'] = publicKey
    headers['X-Directory-Nonce'] = nonce
    headers['X-Directory-Signature'] = await directoryDevice(origin, { nonce, checksum })
  }
  const response = await post(input.action, body)
  if (response.status === 400)
    throw Error(
      input.action === 'search'
        ? 'Use up to eight specific topic, name or institution keywords.'
        : 'Check the published name, campus email and university link.'
    )
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
    throw Error('The shared directory is unavailable. Your local contacts are unchanged.')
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
