import { createHash, randomUUID } from 'node:crypto'
import type { DeskStore } from './desk-store'
import type { DeskState, MailDraft, Prospect } from '../preload/desk'
import type { Envelope, SpaceMail, StoredSpace, SpaceIdentity } from '../preload/spaces'
import type { ReachRow } from '../preload/reach'
import { emailAddress, text } from './outreach-domain'
import { getDesk, performAction, reviewDraft, withSpaceStore } from './desk-service'
import { draftFingerprint } from './desk-domain'

const fileKey = /^[a-f0-9]{64}$/
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const hash = (value: Uint8Array | string): string =>
  createHash('sha256').update(value).digest('hex')
export function identityKey(who: SpaceIdentity): string {
  return hash(
    JSON.stringify([
      emailAddress(who.email),
      text(who.name, 'name', 200),
      text(who.org, 'organization', 300),
      text(who.role, 'role', 300),
      text(who.website, 'source', 2000)
    ])
  )
}
export function cacheResults(store: DeskStore, rows: ReachRow[]): void {
  store.transaction(() => {
    for (const row of rows) {
      if (!row.evidence?.roleConfirmed || !row.evidence?.emailConfirmed) continue
      store.put('space-evidence', identityKey(row), row)
    }
  })
}
export function evidenceFor(store: DeskStore, person: SpaceIdentity): ReachRow {
  const record = store.get<ReachRow>('space-evidence', identityKey(person))
  if (!record?.evidence?.roleConfirmed || !record.evidence.emailConfirmed)
    throw Error('Verify the name, role and published address before continuing.')
  return record
}
export function readWorkspace(): Promise<StoredSpace | undefined> {
  return withSpaceStore((store) => store.get<StoredSpace>('spaces', 'current'))
}
export function saveWorkspace(value: StoredSpace): Promise<number> {
  if (
    typeof value?.json !== 'string' ||
    value.json.length > 32_000_000 ||
    !Number.isSafeInteger(value.revision) ||
    !Array.isArray(value.files) ||
    value.files.length > 2000 ||
    value.files.some((id) => typeof id !== 'string' || !fileKey.test(id))
  )
    throw Error('Check the workspace size and attached files.')
  const parsed = JSON.parse(value.json)
  if (!parsed?.profile || !parsed.prefs || !Array.isArray(parsed.spaces) || !parsed.spaces.length)
    throw Error('Cannot save an incomplete workspace.')
  return withSpaceStore((store) =>
    store.transaction(() => {
      const current = store.get<StoredSpace>('spaces', 'current')
      if ((current?.revision ?? 0) !== value.revision)
        throw Error(
          'This workspace changed in another window. Reopen Spaces to use the latest version.'
        )
      const revision = value.revision + 1
      const files = [...new Set(value.files)]
      for (const id of files)
        if (!current?.files.includes(id) && !store.get('space-files', id))
          throw Error('Select the missing attachment again.')
      store.put('spaces', 'current', { revision, json: value.json, files })
      for (const id of current?.files ?? [])
        if (!files.includes(id)) store.remove('space-files', id)
      return revision
    })
  )
}
export function storeFile(bytes: Uint8Array): Promise<string> {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > 10 * 1024 * 1024)
    throw Error('Choose a file up to 10 MB.')
  const id = hash(bytes)
  return withSpaceStore((store) => {
    if (!store.get('space-files', id))
      store.put('space-files', id, Buffer.from(bytes).toString('base64'))
    return id
  })
}
function content(store: DeskStore, id: string): Buffer {
  if (!fileKey.test(id)) throw Error('Unknown attachment.')
  const raw = store.get<string>('space-files', id)
  if (!raw) throw Error('Select the attachment again.')
  const bytes = Buffer.from(raw, 'base64')
  if (hash(bytes) !== id) throw Error('Attachment changed. Select it again.')
  return bytes
}
export function readFile(id: string): Promise<Uint8Array> {
  return withSpaceStore((store) => content(store, id))
}
export function mailSnapshot(state: DeskState): SpaceMail {
  const accounts = state.accounts.filter((a) => a.provider === 'gmail' || a.provider === 'outlook')
  const contacts = state.prospects.filter((p) => p.origin !== 'test' && !!p.email)
  const ids = new Set(contacts.map((c) => c.id))
  const threads = state.opportunities.filter(
    (o) =>
      ids.has(o.candidateId) &&
      state.messages.some((m) => m.opportunityId === o.id && m.direction === 'outbound')
  )
  const active = new Set(threads.map((o) => o.id))
  const messages = state.messages.filter((m) => m.opportunityId && active.has(m.opportunityId))
  const deliveries = state.drafts
    .filter((d) => ids.has(d.candidateId) && d.id.startsWith('spaces-'))
    .map(({ id, status, candidateId, projectId, accountId }) => ({
      id: id.slice(7),
      status,
      candidateId,
      projectId,
      accountId
    }))
  const { name, school, education, interests } = state.profile
  return {
    accounts,
    defaultId: state.defaultAccountId,
    projects: state.projects,
    contacts,
    threads,
    messages,
    deliveries,
    profile: { name, school, education, interests, signature: state.signature }
  }
}
export async function readMail(): Promise<SpaceMail> {
  return mailSnapshot(await getDesk())
}

function accountKey(a: DeskState['accounts'][number]): string {
  return (a.provider === 'gmail' ? 'Gmail:' : 'Outlook:') + a.email.trim().toLowerCase()
}
function plan(
  store: DeskStore,
  state: DeskState,
  input: Envelope
): { draft: MailDraft; person: Prospect; from: string } {
  if (
    !input ||
    !uuid.test(input.id) ||
    !input.spaceId ||
    (!uuid.test(input.spaceId) && !state.projects.some((p) => p.id === input.spaceId))
  )
    throw Error('Open the saved Space and review this draft again.')
  text(input.spaceName, 'Space name', 150)
  text(input.goal, 'goal', 100)
  const sender = state.accounts.find(
    (a) => ['gmail', 'outlook'].includes(a.provider) && accountKey(a) === input.sender
  )
  if (!sender) throw Error('Connect the sending account and review again.')
  const email = emailAddress(input.person.email)
  const id = 'spaces-' + input.id
  const existing = state.drafts.find((d) => d.id === id)
  if (existing && !['draft', 'failed'].includes(existing.status))
    throw Error('This email is already sent or pending. Sync mail before continuing.')
  if (/[\r\n]/.test(input.subject)) throw Error('Use a single line for the subject.')
  text(input.subject, 'subject', 200)
  text(input.body, 'body', 20000)
  const op = input.threadId ? state.opportunities.find((o) => o.id === input.threadId) : undefined
  if (input.threadId && (!op || op.projectId !== input.spaceId || op.accountId !== sender.id))
    throw Error('Use the account and Space where this thread started.')
  const prior = state.prospects.find(
    (p) => p.projectId === input.spaceId && p.email === email && (!op || op.candidateId === p.id)
  )
  if (prior?.origin === 'test' || (op && !prior))
    throw Error('Check the original thread and recipient.')
  const last = op
    ? state.messages
        .filter((m) => m.opportunityId === op.id && m.accountId === sender.id)
        .sort((a, b) => a.at.localeCompare(b.at))
        .at(-1)
    : undefined
  if (op && (!last || last.id !== input.replyTo || ['Rejection', 'Completed'].includes(op.stage)))
    throw Error('Reopen the conversation and review the latest reply.')
  if (
    !op &&
    prior &&
    state.drafts.some(
      (d) => d.candidateId === prior.id && ['sending', 'sent', 'unknown'].includes(d.status)
    )
  )
    throw Error('This person already has outreach in this Space. Use their original thread.')
  let person = prior
  if (
    !person ||
    !person.verified ||
    person.name !== input.person.name ||
    person.institution !== input.person.org ||
    person.sourceUrl !== input.person.website ||
    (!op && person.directoryRole && person.directoryRole !== input.person.role)
  ) {
    if (prior && (prior.verified || op))
      throw Error('The saved identity changed. Check the original contact.')
    const source = evidenceFor(store, input.person)
    person = {
      id: prior?.id ?? 'space-person-' + hash(JSON.stringify([input.spaceId, email])),
      projectId: input.spaceId,
      name: source.name,
      institution: source.org,
      email,
      sourceUrl: source.website,
      summary: source.rationale,
      eligibility: source.evidence.eligibility,
      sourceExcerpt: source.evidence.excerpt,
      checkedAt: source.evidence.checkedAt,
      verified: true,
      evidence: source.evidence,
      origin: 'research',
      directoryRole: source.role,
      directoryRegion: source.region,
      directoryScore: source.score,
      directorySource: source.source,
      reviewDecision: 'approved'
    }
  }
  if (existing && (existing.candidateId !== person.id || existing.projectId !== input.spaceId))
    throw Error('Review the updated recipient.')
  const now = new Date().toISOString()
  const draft: MailDraft = {
    id,
    candidateId: person.id,
    projectId: input.spaceId,
    accountId: sender.id,
    to: email,
    subject: input.subject,
    body: input.body,
    attachments: [],
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    status: 'draft',
    revision: (existing?.revision ?? 0) + 1,
    opportunityId: op?.id,
    inReplyTo: last?.messageId,
    references: last ? [...last.references, last.messageId].filter(Boolean) : []
  }
  if (input.attachment) {
    const f = input.attachment
    const filename = text(f.name, 'filename', 255)
    if (
      filename !== f.name ||
      /[\\/\r\n\0]/.test(filename) ||
      !fileKey.test(f.id) ||
      !Number.isSafeInteger(f.size) ||
      f.size < 1 ||
      f.size > 10485760
    )
      throw Error('Check the attachment.')
    draft.attachments = [{ id: 'spaces-' + f.id, name: filename, sha256: f.id, size: f.size }]
  }
  return { draft, person, from: sender.email }
}

interface Pending {
  entry: Envelope
  fingerprint: string
  expires: number
}
const pending = new Map<string, Pending>()
export function clearReviews(): void {
  pending.clear()
}
export function prepareMail(entries: Envelope[]): Promise<string[]> {
  if (
    !Array.isArray(entries) ||
    !entries.length ||
    entries.length > 100 ||
    new Set(entries.map((e) => e.id)).size !== entries.length ||
    new Set(entries.map((e) => e.spaceId)).size !== 1 ||
    new Set(entries.map((e) => emailAddress(e.person.email))).size !== entries.length
  )
    throw Error('Review up to 100 different recipients.')
  return withSpaceStore((store) => {
    const state = store.load()
    const batch = entries.map((entry) => {
      const { draft, from } = plan(store, state, entry)
      return {
        entry: structuredClone(entry),
        fingerprint: draftFingerprint(draft, from),
        expires: Date.now() + 15 * 60000
      }
    })
    pending.clear()
    return batch.map((x) => {
      const k = randomUUID()
      pending.set(k, x)
      return k
    })
  })
}
export async function deliverMail(token: string): Promise<'sent' | 'unknown' | 'failed'> {
  const item = pending.get(token)
  pending.delete(token)
  if (!item || item.expires < Date.now()) throw Error('Review the exact current email again.')
  const { entry, fingerprint } = item
  const staged = await withSpaceStore((store) => {
    const state = store.load()
    const { draft, person, from } = plan(store, state, entry)
    if (draftFingerprint(draft, from) !== fingerprint)
      throw Error('The message changed. Review the latest version.')
    const extra: { kind: string; id: string; value: { data: string } }[] = []
    for (const f of draft.attachments) {
      const bytes = content(store, f.sha256)
      if (bytes.length !== f.size) throw Error('Select this file again.')
      extra.push({ kind: 'attachments', id: f.id, value: { data: bytes.toString('base64') } })
    }
    if (!state.projects.some((p) => p.id === draft.projectId))
      state.projects.push({
        id: draft.projectId,
        name: entry.spaceName,
        goal: entry.goal,
        createdAt: draft.createdAt
      })
    state.prospects = [...state.prospects.filter((c) => c.id !== person.id), person]
    state.drafts = [...state.drafts.filter((d) => d.id !== draft.id), draft]
    store.save(state, extra)
    return draft
  })
  const review = await reviewDraft(staged.id, staged.revision)
  if (draftFingerprint(review.draft, review.from) !== fingerprint)
    throw Error('The email changed. Review it again.')
  const next = await performAction({
    type: 'send',
    id: staged.id,
    revision: staged.revision,
    reviewToken: review.token
  })
  const result = next.drafts.find((d) => d.id === staged.id)
  return result?.status === 'sent' ? 'sent' : result?.status === 'failed' ? 'failed' : 'unknown'
}
