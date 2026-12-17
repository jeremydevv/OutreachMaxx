import {
  archiveInactive,
  canApproveContact,
  makeCriteria,
  newSpace,
  service,
  address,
  lastMessage,
  newDraft,
  type Workspace,
  type Space,
  type Draft,
  type Contact,
  type Message,
  type AccountId
} from './model'
import type { Account, Prospect } from '../../../preload/desk'
import type {
  SpaceMail,
  SpaceFile,
  SpaceIdentity,
  Envelope,
  DraftProvider,
  DraftRequest,
  ProviderInfo,
  SpaceSnapshot,
  SpacesApi,
  StoredSpace
} from '../../../preload/spaces'
import { draftFacts } from './education'
import { interview, outcome } from './replySort'
import { learnContact } from './contactData'

export function connected(): SpacesApi | undefined {
  return window.outreachmaxx?.spaces
}
export function accountKey(a: Account): AccountId {
  return ((a.provider === 'gmail' ? 'Gmail:' : 'Outlook:') + a.email.toLowerCase()) as AccountId
}
export function identity(p: Contact): SpaceIdentity {
  return { name: p.name, email: p.email, role: p.role, org: p.org, website: p.website || '' }
}
export function senderId(mail: SpaceMail, account: AccountId): string {
  return mail.accounts.find((a) => accountKey(a) === account)?.id || ''
}
export function errorText(err: unknown): string {
  const s = err instanceof Error ? err.message : 'Try again.'
  return s.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '').slice(0, 240)
}

const ids = new WeakMap<File, Promise<string>>()
let referenced = new Set<File>()
function remember(files: Iterable<File>): void {
  const keep = new Set(files)
  for (const file of referenced) if (!keep.has(file)) ids.delete(file)
  referenced = keep
}
async function refFor(file: File, api: SpacesApi): Promise<SpaceFile> {
  let id = ids.get(file)
  if (!id) {
    id = file.arrayBuffer().then((buf) => api.storeFile(new Uint8Array(buf)))
    ids.set(file, id)
    id.catch(() => ids.delete(file))
  }
  return {
    id: await id,
    name: file.name,
    type: file.type,
    size: file.size,
    modified: file.lastModified
  }
}

export async function encodeWorkspace(
  data: Workspace,
  revision: number,
  api: SpacesApi
): Promise<StoredSpace> {
  const refs = new Map<File, SpaceFile>()
  if (data.profile.resume) refs.set(data.profile.resume, await refFor(data.profile.resume, api))
  for (const s of data.spaces)
    for (const p of s.people) {
      const file = p.draft?.attachmentFile
      if (file && !refs.has(file)) refs.set(file, await refFor(file, api))
    }
  remember(refs.keys())
  const json = JSON.stringify(data, (_k, v) =>
    v instanceof File ? (refs.has(v) ? { fileRef: refs.get(v) } : undefined) : v
  )
  return { json, revision, files: [...new Set([...refs.values()].map((r) => r.id))] }
}
export async function restoreWorkspace(saved: StoredSpace, api: SpacesApi): Promise<Workspace> {
  const records = new Map<string, Uint8Array>()
  for (const key of saved.files) records.set(key, await api.readFile(key))
  const cache = new Map<string, File>()
  const restored: Workspace = JSON.parse(saved.json, (_k, v) => {
    const f = v?.fileRef as SpaceFile | undefined
    if (!f) return v
    const bytes = records.get(f.id)
    if (!bytes || bytes.length !== f.size) throw Error('A saved document could not be opened.')
    const k = JSON.stringify(f)
    let file = cache.get(k)
    if (!file) {
      file = new File([new Uint8Array(bytes)], f.name, { type: f.type, lastModified: f.modified })
      ids.set(file, Promise.resolve(f.id))
      cache.set(k, file)
    }
    return file
  })
  remember(cache.values())
  return restored
}
export const providerNames = {
  local: 'Local model',
  apple: 'Apple Intelligence',
  openrouter: 'OpenRouter',
  chatgpt: 'ChatGPT',
  anthropic: 'Claude',
  openai: 'OpenAI API'
} as const
export function providerSettings(
  info: ProviderInfo
): Pick<Workspace['prefs'], 'provider' | 'chatgpt'> {
  const selected = info.selected?.provider
  return {
    chatgpt: !!selected,
    provider: selected ? providerNames[selected] : undefined
  }
}
function importContact(c: Prospect): Contact {
  return {
    id: c.email,
    name: c.name,
    email: c.email,
    role: c.directoryRole || 'Professor',
    org: c.institution,
    source: c.directorySource || 'Public profile',
    score: c.directoryScore || 0,
    website: c.sourceUrl,
    region: c.directoryRegion || '',
    area: c.summary,
    rationale: c.summary,
    notes: '',
    tags: [],
    batchId: '',
    unread: false,
    messages: [],
    decision: c.verified && c.reviewDecision === 'approved' ? 'Ready' : 'Needs review',
    verified: c.verified,
    sourceIdentity: {
      name: c.name,
      email: c.email,
      org: c.institution,
      role: c.directoryRole || 'Professor',
      website: c.sourceUrl
    },
    evidence: c.evidence
  }
}
// Only provider-correlated conversations enter a Space. A name or subject match is never sufficient.
export function reconcile(data: Workspace, mail: SpaceMail): Workspace {
  const byId = new Map(mail.accounts.map((a) => [a.id, accountKey(a)]))
  const accounts = [...byId.values()]
  const sender = byId.get(mail.defaultId) || accounts[0] || 'Gmail:'
  const spaces = data.spaces.slice()
  const receipts = new Map(mail.deliveries.map((d) => [d.id, d]))
  const groups = new Map<string, typeof mail.messages>()
  for (const m of mail.messages) {
    if (!m.opportunityId) continue
    const row = groups.get(m.opportunityId) || []
    row.push(m)
    groups.set(m.opportunityId, row)
  }
  const contacts = new Map<string, Prospect[]>()
  for (const c of mail.contacts) {
    const list = contacts.get(c.projectId) || []
    list.push(c)
    contacts.set(c.projectId, list)
  }
  const byPerson = new Map(mail.threads.map((t) => [t.candidateId, t]))
  for (const project of mail.projects) {
    if (!contacts.has(project.id) || spaces.some((s) => s.id === project.id)) continue
    const goal = /intern/i.test(project.goal)
      ? 'Internship'
      : /job|employment/i.test(project.goal)
        ? 'Job'
        : 'Research'
    spaces.push(
      newSpace(project.id, {
        ...makeCriteria(goal, data.profile.level),
        name: project.name,
        topics: data.profile.interests || project.goal
      })
    )
  }
  const result = spaces.map((s) => {
    const people = new Map(s.people.map((p) => [p.email.toLowerCase(), p]))
    for (const c of contacts.get(s.id) || []) {
      const key = c.email.toLowerCase()
      let person = people.get(key) ?? importContact(c)
      const delivery = person.draft?.deliveryId ? receipts.get(person.draft.deliveryId) : undefined
      if (delivery?.status === 'sent') person = { ...person, draft: undefined }
      else if (delivery && person.draft)
        person = {
          ...person,
          draft: { ...person.draft, held: ['sending', 'unknown'].includes(delivery.status) }
        }
      const op = byPerson.get(c.id)
      if (op) {
        const saved = new Map(person.messages.map((m) => [m.recordId, m]))
        const items = (groups.get(op.id) || []).sort((a, b) => a.at.localeCompare(b.at))
        const messages: Message[] = items.map((m) => ({
          recordId: m.id,
          deliveryId: m.draftId?.replace(/^spaces-/, ''),
          subject: m.subject,
          body: m.body,
          incoming: m.direction === 'inbound',
          automatic: m.automatic,
          at: Date.parse(m.at),
          attachment: m.attachmentNames?.join(', ') || undefined,
          sender:
            byId.get(m.accountId) ||
            saved.get(m.id)?.sender ||
            person.messages[0]?.sender ||
            'Gmail:'
        }))
        const incoming = messages.filter(
          (m) => m.incoming && !m.automatic && !saved.has(m.recordId)
        )
        for (const msg of incoming) person = learnContact(person, msg.body, msg.at)
        const local =
          data.prefs.sorting && !person.manual
            ? messages
                .slice()
                .reverse()
                .map(outcome)
                .find((v) => !!v)
            : undefined
        const next =
          op.stage === 'Accepted'
            ? 'Accepted'
            : op.stage === 'Rejection'
              ? 'Declined'
              : op.stage === 'Completed'
                ? 'Archived'
                : (local ??
                  (messages.some((m) => m.incoming && !m.automatic) ? 'Pending' : 'Email sent'))
        const decided = next === 'Accepted' || next === 'Declined'
        const reveal =
          decided &&
          !person.manual &&
          data.prefs.sorting &&
          data.prefs.revealDecisions !== false &&
          person.stage !== next
        const manual = person.manual || !data.prefs.sorting
        const stage =
          manual && person.stage
            ? person.stage
            : reveal
              ? 'Pending'
              : person.stage === 'Archived' && !incoming.length
                ? 'Archived'
                : next
        person = {
          ...person,
          threadId: op.id,
          messages,
          unread: person.unread || incoming.length > 0,
          decision: 'Ready',
          stage,
          pendingDecision: reveal ? next : undefined,
          followUp: incoming.length ? undefined : person.followUp,
          tags:
            !manual && !person.tags.includes('Interview') && incoming.some(interview)
              ? [...person.tags, 'Interview']
              : person.tags
        }
      }
      people.set(key, person)
    }
    return {
      ...s,
      people: [...people.values()].map((p) =>
        p.draft?.sender.endsWith(':') && accounts.length
          ? { ...p, draft: { ...p.draft, sender } }
          : p
      )
    }
  })
  return { ...data, prefs: { ...data.prefs, accounts, sender }, spaces: result }
}
export async function initialWorkspace(
  snapshot: SpaceSnapshot,
  api: SpacesApi
): Promise<{ data: Workspace; fresh: boolean }> {
  const { mail, saved, ai } = snapshot
  const p = mail.profile
  const data: Workspace = saved
    ? await restoreWorkspace(saved, api)
    : {
        profile: {
          name: p.name,
          school: p.school,
          level: p.education || 'High school',
          interests: p.interests.join(', '),
          signature: p.signature || p.name,
          projects: ''
        },
        prefs: {
          theme: 'System',
          chatgpt: false,
          sender: 'Gmail:',
          accounts: [],
          archiveDays: 14,
          sorting: true
        },
        spaces: []
      }
  data.prefs = { ...data.prefs, ...providerSettings(ai) }
  const merged = reconcile(data, mail)
  const fresh = merged.spaces.length === 0
  if (fresh)
    merged.spaces = [
      newSpace(crypto.randomUUID(), {
        ...makeCriteria('Research', p.education),
        name: 'Research outreach',
        topics: data.profile.interests
      })
    ]
  return { data: archiveInactive(merged, Date.now()), fresh }
}
// Preserve the order chosen on opening, while reading edits (including Undo)
// from the workspace. Never substitute a different recipient or draft.
export function reviewContacts(opened: Contact[], people: Contact[]): Contact[] | undefined {
  const byId = new Map(people.map((p) => [p.id, p]))
  const items: Contact[] = []
  for (const original of opened) {
    const current = byId.get(original.id)
    if (
      !current?.draft ||
      current.draft.deliveryId !== original.draft?.deliveryId ||
      current.email !== original.email ||
      current.threadId !== original.threadId
    )
      return
    // A background profile lookup can update the photo, links or history
    // during review. Only fields used by the envelope or its checks matter.
    const unchanged =
      current.draft === original.draft &&
      current.messages === original.messages &&
      current.name === original.name &&
      current.org === original.org &&
      current.role === original.role &&
      current.website === original.website &&
      current.sourceIdentity === original.sourceIdentity &&
      canApproveContact(current) === canApproveContact(original)
    items.push(unchanged ? original : current)
  }
  return items.every((p, i) => p === opened[i]) ? opened : items
}

// The service keeps only the latest review and invalidates all previous
// tokens on prepare. A slower attachment or workspace flush must not let
// a discarded selection invalidate the one now visible in the dialog.
// Serialize only the final registration, including across modal remounts.
let reviewQueue: Promise<void> = Promise.resolve()
export function prepareReview(
  api: Pick<SpacesApi, 'prepare'>,
  entries: Envelope[],
  current: () => boolean
): Promise<string[]> {
  const registration = reviewQueue.then(async () => {
    if (!current()) return []
    const tokens = await api.prepare(entries)
    return current() ? tokens : []
  })
  // Report the error to the caller but allow the next review to proceed.
  reviewQueue = registration.then(
    () => undefined,
    () => undefined
  )
  return registration
}

export async function envelope(space: Space, p: Contact, api: SpacesApi): Promise<Envelope> {
  const d = p.draft!
  if (!d.deliveryId || d.held || !d.sender || !d.sender.includes(':'))
    throw Error('Check the sender and recipient.')
  // A restored file or thread must agree with what the person sees in review.
  if (d.attachment !== d.attachmentFile?.name)
    throw Error('Remove and reattach the file before sending.')
  const person = p.sourceIdentity && p.messages.length ? p.sourceIdentity : identity(p)
  if (person.email.toLowerCase() !== p.email.toLowerCase())
    throw Error('Check the recipient against the original conversation.')
  return {
    id: d.deliveryId,
    spaceId: space.id,
    spaceName: space.name,
    goal: space.goal,
    person,
    sender: service(d.sender) + ':' + address(d.sender),
    subject: d.subject,
    body: d.body,
    attachment: d.attachmentFile ? await refFor(d.attachmentFile, api) : undefined,
    threadId: p.threadId,
    replyTo: lastMessage(p)?.recordId
  }
}
export function writingInputs(
  p: Contact,
  s: Space,
  data: Workspace
): Omit<DraftRequest, 'selection' | 'previous' | 'alternative'> {
  const fields = Object.fromEntries(
    draftFacts(data.profile, p, s.goal).map(({ field, value }) => [field, value])
  )
  return {
    goal: s.goal,
    topics: s.topics,
    person: { name: p.name, role: p.role, area: p.area, org: p.org, excerpt: p.evidence?.excerpt },
    fields
  }
}

// Used only for detecting changes while the model is running. Nothing is persisted.
export function writingRevision(p: Contact, s: Space, data: Workspace): string {
  return JSON.stringify([
    s.id,
    p.id,
    p.email,
    p.decision,
    p.messages.length,
    p.draft,
    data.profile.signature,
    data.profile.name,
    writingInputs(p, s, data)
  ])
}

export function priorDrafts(data: Workspace): string[] {
  return data.spaces
    .flatMap((s) =>
      s.people.flatMap((p) => [
        p.draft?.body,
        ...p.messages.filter((m) => !m.incoming).map((m) => m.body)
      ])
    )
    .filter((x): x is string => !!x)
}

export class ContactDraftIssue extends Error {}

export async function makePersonalDraft(
  api: SpacesApi,
  p: Contact,
  s: Space,
  data: Workspace,
  previous: string[],
  selection?: DraftProvider,
  alternative = false
): Promise<Draft> {
  const draft = newDraft(p, s, data.profile, data.prefs.sender, false)
  draft.deliveryId = crypto.randomUUID()
  if (!selection || p.messages.length) return draft
  const parts = await api.generate({
    ...writingInputs(p, s, data),
    selection,
    alternative,
    previous: previous.slice(-100).map((v) => v.slice(0, 4000))
  })
  if ('needsReview' in parts) throw new ContactDraftIssue(parts.needsReview)
  const name =
    p.role === 'Hiring office'
      ? 'hiring team'
      : /\bprofessor\b/i.test(p.role)
        ? 'Professor ' + p.name.trim().split(/\s+/).at(-1)
        : p.name.trim().split(/\s+/)[0]
  const signature = data.profile.signature.trim() || data.profile.name
  return {
    ...draft,
    subject: parts.subject,
    body: 'Hello ' + name + ',\n\n' + parts.body + '\n\n' + signature
  }
}

export async function accountChange(
  live: import('./useConnected').LiveControls,
  kind: 'defaultAccount' | 'disconnect',
  key: AccountId
): Promise<void> {
  const id = senderId(live.mail, key)
  if (!id) throw Error('This account has already changed.')
  await window.outreachmaxx!.deskAction({ type: kind, id })
  await live.refresh()
}
