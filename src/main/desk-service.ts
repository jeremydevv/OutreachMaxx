import { resourcesPath, app, dialog } from './platform'
import { randomUUID, createHash, randomBytes } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type {
  Account,
  DeskAction,
  DeskState,
  MailDraft,
  Opportunity,
  Prospect
} from '../preload/desk'
import { DeskStore } from './desk-store'
import {
  applyStage,
  draftFingerprint,
  ingest,
  matchingOpportunity,
  recoverDrafts,
  stopNoResponseReminder
} from './desk-domain'
import { emailAddress, text, validateProfile, publicSource } from './outreach-domain'
import { readUniversityPage } from './research'
import { authorizeEmail, cancelEmailConnection } from './email-service'
import {
  credential,
  submitMail,
  SubmissionError,
  ProviderSyncError,
  syncOutlook,
  syncGmail,
  type MailSecret,
  type Checkpoint
} from './mail-adapters'
import { prepareMatch, MATCH_VERSION, type MatchValue } from './matching-contract'
import { askAi as requestAi, cancelAi, matchWithEvidence } from './desk-ai'
import {
  recordsPrompt,
  factsPrompt,
  rewritePrompt,
  parseRewrite,
  classificationPrompt,
  newMessageText,
  parseClassification
} from './desk-prompts'
import { trackAi } from './ai-activity'

import { helperDirectory, runReach, verifyFacultyProfile } from './reach'
import type { ReachEvent, ReachRow } from '../preload/reach'
import type { SavedSearch } from '../preload/desk'
import { chooseMaterials, parseContextFacts, parseProfileRecords } from './context-materials'

const askAi: typeof requestAi = (...args) => trackAi(() => requestAi(...args))
const now = (): string => new Date().toISOString()
function staleMatches(state: DeskState, projectId?: string): void {
  for (const person of state.prospects)
    if (person.match && (!projectId || person.projectId === projectId))
      person.match = { ...person.match, selected: false, stale: true }
}
function changedMatchEvidence(state: DeskState, before: Prospect, after: Prospect): boolean {
  return (
    prepareMatch(state, [before], before.projectId).fingerprint !==
    prepareMatch(state, [after], after.projectId).fingerprint
  )
}
let store: DeskStore | undefined
let queue: Promise<unknown> = Promise.resolve()
let syncTask: Promise<DeskState> | undefined
let generation = 0
let researchController: AbortController | undefined
let notify = (): void => {}
const reviews = new Map<string, { fingerprint: string; expires: number }>()
function db(): DeskStore {
  if (!store) {
    store = new DeskStore()
    const s = store.load()
    let changed = recoverDrafts(s)
    for (const person of s.prospects)
      if (person.match && person.match.version !== MATCH_VERSION) {
        person.match = { ...person.match, selected: false, stale: true }
        changed = true
      }
    for (const item of s.searches)
      if (item.status === 'running') {
        item.status = 'stopped'
        changed = true
      }
    for (const account of s.accounts) {
      if (!['gmail', 'outlook'].includes(account.provider)) {
        account.health = 'Unsupported: connect Gmail or Outlook with OAuth'
        changed = true
      }
    }
    if (
      !s.accounts.some(
        (a) => a.id === s.defaultAccountId && ['gmail', 'outlook'].includes(a.provider)
      )
    ) {
      s.defaultAccountId =
        s.accounts.find((a) => ['gmail', 'outlook'].includes(a.provider))?.id ?? ''
      changed = true
    }
    if (changed) store.save(s)
  }
  return store
}
function serial<T>(fn: () => Promise<T> | T): Promise<T> {
  const p = queue.then(fn)
  queue = p.catch(() => undefined)
  return p
}
function save(s: DeskState, extra: { kind: string; id: string; value: unknown }[] = []): DeskState {
  db().save(s, extra)
  notify()
  return s
}
function account(s: DeskState, id: string, allowUnsupported = false): Account {
  const a = s.accounts.find((x) => x.id === id)
  if (!a) throw new Error('Choose a connected sending account.')
  if (!allowUnsupported && !['gmail', 'outlook'].includes(a.provider))
    throw new Error('Choose a Gmail or Outlook account connected with OAuth.')
  return a
}
function prospect(s: DeskState, id: string): Prospect {
  const c = s.prospects.find((x) => x.id === id)
  if (!c) throw new Error('This prospect is no longer available.')
  return c
}
function opportunity(s: DeskState, id: string): Opportunity {
  const o = s.opportunities.find((x) => x.id === id)
  if (!o) throw new Error('This opportunity is no longer available.')
  return o
}
function draft(s: DeskState, id: string): MailDraft {
  const d = s.drafts.find((x) => x.id === id)
  if (!d) throw new Error('This draft is no longer available.')
  return d
}
function editable(d: MailDraft, revision: number): void {
  if (!['draft', 'failed'].includes(d.status))
    throw new Error('This message is sent or on hold. Sync mail to resolve its status.')
  if (d.revision !== revision) throw new Error('The draft changed. Open the latest version.')
}
function touch(d: MailDraft): void {
  d.revision++
  d.updatedAt = now()
  d.status = 'draft'
  d.error = undefined
  reviews.delete(d.id)
}
export function onDeskChange(callback: () => void): void {
  notify = callback
}
export function stopResearch(): void {
  researchController?.abort()
}
export function cancelWork(): void {
  stopResearch()
  generation++
  cancelAi()
  cancelEmailConnection()
}
function archiveUnanswered(current: DeskStore): DeskState {
  const state = current.load()
  let changed = false
  for (const op of state.opportunities) {
    if (op.archivedAt || op.archiveSuppressed || op.stage !== 'Awaiting reply') continue
    const messages = state.messages.filter((m) => m.opportunityId === op.id)
    if (messages.some((m) => m.direction === 'inbound' && !m.automatic)) continue
    const latest = messages
      .filter((m) => m.direction === 'outbound')
      .sort((a, b) => b.at.localeCompare(a.at))[0]
    if (latest && Date.now() - Date.parse(latest.at) >= (state.archiveDays ?? 14) * 86400000) {
      op.archivedAt = now()
      changed = true
    }
  }
  if (changed) current.save(state)
  return state
}
export async function getDesk(): Promise<DeskState> {
  return serial(() => archiveUnanswered(db()))
}
function rememberDraft(d: MailDraft): void {
  const versions = db().get<MailDraft[]>('draftVersions', d.id) ?? []
  if (!versions.some((version) => version.revision === d.revision)) {
    versions.push(structuredClone(d))
    db().put('draftVersions', d.id, versions.slice(-20))
  }
}
export function getDraftVersions(id: string): Promise<MailDraft[]> {
  text(id, 'draft ID', 150)
  return serial(() => {
    draft(db().load(), id)
    return db().get<MailDraft[]>('draftVersions', id) ?? []
  })
}
export function reviewDraft(
  id: string,
  revision: number
): Promise<{ token: string; draft: MailDraft; from: string }> {
  return serial(() => {
    const s = db().load()
    const d = draft(s, id)
    editable(d, revision)
    const a = account(s, d.accountId)
    const c = prospect(s, d.candidateId)
    if (!c.verified) throw new Error('Verify the public contact source before sending.')
    if (c.origin === 'test') throw Error('Choose a contact with a verified source.')
    if (emailAddress(d.to) !== c.email)
      throw new Error('The recipient changed. Create a new draft.')
    text(d.subject, 'subject', 200)
    if (/[\r\n]/.test(d.subject)) throw new Error('Use a single-line subject.')
    text(d.body, 'email body', 20000)
    const fingerprint = draftFingerprint(d, a.email)
    const token = randomUUID()
    reviews.set(d.id, { fingerprint: token + ':' + fingerprint, expires: Date.now() + 15 * 60000 })
    return { token, draft: d, from: a.email }
  })
}
async function connect(a: Extract<DeskAction, { type: 'connectOauth' }>): Promise<DeskState> {
  if ((await getDesk()).drafts.some((d) => d.status === 'sending'))
    throw new Error('Wait for the current send before changing connections.')
  const epoch = generation
  const session = await authorizeEmail(a.provider)
  if (!session || session.provider !== a.provider)
    throw new Error('Email authorization did not finish.')
  const secret: MailSecret = { kind: 'oauth', session }
  const email = session.email
  const provider = session.provider

  return serial(() => {
    if (epoch !== generation) throw new Error('Connection canceled.')
    const s = db().load()
    const key = provider + ':' + email.trim().toLowerCase()
    const existing = s.accounts.find(
      (x) => x.email.toLowerCase() === email.toLowerCase() && x.provider === provider
    )
    // Reuse the original mailbox id after an OAuth reconnect. A different
    // address must never inherit a suspended thread or its sync cursor.
    const links = db().get<Record<string, string>>('account-links', 'mailboxes') ?? {}
    const previous = links[key]
    const id =
      existing?.id ??
      (previous && !s.accounts.some((a) => a.id === previous) ? previous : randomUUID())
    const item: Account = { id, email, provider, health: 'Connected' }
    s.accounts = [...s.accounts.filter((x) => x.id !== id), item]
    s.defaultAccountId ||= id
    for (const d of s.drafts) {
      const legacy = d as MailDraft & { from?: string }
      if (!d.accountId && (!legacy.from || legacy.from === email)) {
        d.accountId = id
        delete legacy.from
      }
    }
    return save(s, [
      { kind: 'secrets', id, value: secret },
      { kind: 'account-links', id: 'mailboxes', value: { ...links, [key]: id } }
    ])
  })
}
export async function performAction(a: DeskAction): Promise<DeskState> {
  if (!a || typeof a !== 'object' || Array.isArray(a) || typeof a.type !== 'string')
    throw new Error('Invalid action.')
  for (const key of ['id', 'candidateId', 'opportunityId', 'projectId', 'messageId'] as const) {
    if (key in a && (a as unknown as Record<string, unknown>)[key] !== undefined)
      text((a as unknown as Record<string, unknown>)[key], key, 150)
  }
  if ('revision' in a && (!Number.isSafeInteger(a.revision) || a.revision < 1))
    throw new Error('Invalid draft revision.')
  if (
    a.type === 'saveDraft' &&
    (!a.draft ||
      typeof a.draft !== 'object' ||
      !Array.isArray(a.draft.attachments) ||
      a.draft.attachments.length > 20 ||
      !Number.isSafeInteger(a.draft.revision))
  )
    throw new Error('Invalid draft.')
  if (
    a.type === 'research' &&
    (typeof a.remote !== 'boolean' ||
      typeof a.location !== 'string' ||
      typeof a.institution !== 'string')
  )
    throw new Error('Invalid research filters.')
  if (a.type === 'connectOauth' && !['gmail', 'outlook'].includes(a.provider))
    throw new Error('Choose a supported email provider.')
  if (a.type === 'connectOauth') return connect(a)
  if (a.type === 'importMaterials') {
    const materials = await chooseMaterials()
    return serial(() => {
      const state = db().load()
      const additions = materials.filter(
        (item) => !state.materials.some((m) => m.sha256 === item.sha256)
      )
      if (state.materials.length + additions.length > 20)
        throw new Error('Keep up to twenty documents in your outreach context.')
      state.materials.push(...additions)
      state.lastImportedMaterialIds = materials.map(
        (item) => state.materials.find((m) => m.sha256 === item.sha256)!.id
      )
      return save(state)
    })
  }
  if (a.type === 'extractRecords') {
    if (
      !Array.isArray(a.materialIds) ||
      !a.materialIds.length ||
      a.materialIds.length > 5 ||
      a.materialIds.some((id) => typeof id !== 'string')
    )
      throw new Error('Choose one to five résumé documents.')
    const state = await getDesk()
    const ids = [...new Set(a.materialIds)]
    const materials = ids.map((id) => state.materials.find((m) => m.id === id))
    if (materials.some((m) => !m)) throw new Error('Choose saved résumé documents.')
    const selected = materials.filter((m): m is NonNullable<typeof m> => !!m)
    const epoch = generation
    const response = await askAi(recordsPrompt(selected))
    const records = parseProfileRecords(response, selected)
    return serial(() => {
      if (epoch !== generation)
        throw new Error('Résumé reading canceled. Your documents remain saved.')
      const latest = db().load()
      if (
        selected.some(
          (m) => !latest.materials.some((saved) => saved.id === m.id && saved.sha256 === m.sha256)
        )
      )
        throw new Error('The selected documents changed. Read the résumé again.')
      latest.suggestedRecords = [
        ...(latest.suggestedRecords ?? []).filter((r) => !ids.includes(r.source?.materialId ?? '')),
        ...records
      ]
      return save(latest)
    })
  }
  if (a.type === 'approveRecords')
    return serial(() => {
      if (!Array.isArray(a.ids) || a.ids.length > 25 || a.ids.some((id) => typeof id !== 'string'))
        throw new Error('Choose résumé records to add.')
      const state = db().load()
      const ids = [...new Set(a.ids)]
      const records = ids.map((id) => (state.suggestedRecords ?? []).find((r) => r.id === id))
      if (records.some((r) => !r))
        throw new Error('A résumé record changed. Review the current suggestions.')
      const active = state.profileRecords ?? []
      const additions = records.filter(
        (r): r is NonNullable<typeof r> => !!r && !active.some((a) => a.id === r.id)
      )
      state.profileRecords = [...active, ...additions]
      state.suggestedRecords = (state.suggestedRecords ?? []).filter((r) => !ids.includes(r.id))
      if (additions.length) staleMatches(state)
      return save(state)
    })
  if (a.type === 'buildContext') {
    const state = await getDesk()
    if (!state.materials.length) throw new Error('Import a résumé or document first.')
    const epoch = generation
    const facts: ReturnType<typeof parseContextFacts> = []
    for (let index = 0; index < state.materials.length; index += 5) {
      if (epoch !== generation)
        throw new Error('Context analysis canceled. Your documents remain saved.')
      const chunk = state.materials.slice(index, index + 5)
      const result = await askAi(factsPrompt(chunk))
      facts.push(...parseContextFacts(result, chunk))
    }
    if (!facts.length)
      throw new Error('No source-backed facts were found. Your documents remain saved.')
    return serial(() => {
      if (epoch !== generation) throw new Error('Context analysis canceled.')
      const latest = db().load()
      if (
        state.materials.some(
          (m) => !latest.materials.some((saved) => saved.id === m.id && saved.sha256 === m.sha256)
        )
      )
        throw Error('The selected documents changed. Build your profile again.')
      latest.contextFacts = [
        ...latest.contextFacts.filter((f) => f.approved),
        ...facts.filter(
          (f) => !latest.contextFacts.some((old) => old.approved && old.text === f.text)
        )
      ]
      return save(latest)
    })
  }
  if (a.type === 'approveContext')
    return serial(() => {
      if (!Array.isArray(a.ids) || a.ids.length > 200 || a.ids.some((id) => typeof id !== 'string'))
        throw new Error('Choose context facts to use.')
      const state = db().load()
      const approved = state.contextFacts
        .filter((f) => f.approved)
        .map((f) => f.id)
        .sort()
        .join(',')
      for (const fact of state.contextFacts) fact.approved = a.ids.includes(fact.id)
      if (
        state.contextFacts
          .filter((f) => f.approved)
          .map((f) => f.id)
          .sort()
          .join(',') !== approved
      )
        staleMatches(state)
      return save(state)
    })
  if (a.type === 'matchProspects') return matchProspects(a)
  if (a.type === 'batchDraft') {
    if (!Array.isArray(a.candidateIds) || !a.candidateIds.length || a.candidateIds.length > 10)
      throw new Error('Select one to ten professors.')
    const state = await getDesk()
    const epoch = generation
    for (const id of [...new Set(a.candidateIds)]) {
      if (epoch !== generation)
        throw new Error('Draft creation canceled. Completed drafts are saved.')
      const person = prospect(state, id)
      if (person.projectId !== a.projectId || !person.verified || !person.email)
        throw new Error('Choose verified contacts from this project. Earlier drafts remain saved.')
      const drafted = await performAction({ type: 'draft', candidateId: id })
      const draft = drafted.drafts.find(
        (d) => d.candidateId === id && !d.opportunityId && ['draft', 'failed'].includes(d.status)
      )
      if (draft)
        await rewrite({
          type: 'rewrite',
          id: draft.id,
          revision: draft.revision,
          instruction:
            'Write a concise personalized introduction and research opportunity request using the approved context facts most relevant to this professor. State the specific overlap without inventing experience. This draft is for individual review, never sending.'
        })
    }
    return getDesk()
  }
  if (a.type === 'stopResearch') {
    stopResearch()
    return getDesk()
  }
  if (a.type === 'research') return research(a)
  if (a.type === 'rewrite') return rewrite(a)
  if (a.type === 'addProspect') return addProspect(a)
  if (a.type === 'attach') return attach(a)
  if (a.type === 'send') return send(a)
  if (a.type === 'draft' && a.opportunityId) await syncMail()
  return serial(() => {
    const s = db().load()
    switch (a.type) {
      case 'matchingPreferences': {
        if (
          !Array.isArray(a.topics) ||
          a.topics.length > 30 ||
          !Array.isArray(a.prioritizedProjectIds) ||
          typeof a.learnFromFeedback !== 'boolean'
        )
          throw new Error('Invalid matching preferences.')
        const project = s.projects.find((p) => p.id === a.projectId)
        if (!project) throw new Error('Choose a project.')
        const ids = [...new Set(a.prioritizedProjectIds)]
        if (
          ids.some(
            (id) => !(s.profileRecords ?? []).some((r) => r.kind === 'project' && r.id === id)
          )
        )
          throw new Error('Choose projects from your profile.')
        s.profile.interests = a.topics.map((t) => text(t, 'topic', 100))
        project.goal = text(a.goal, 'opportunity', 2000)
        s.matchingPreferences = {
          prioritizedProjectIds: ids,
          learnFromFeedback: a.learnFromFeedback
        }
        staleMatches(s)
        break
      }
      case 'editSuggestedRecord':
      case 'profileRecord': {
        const record = a.record
        if (!record || !['project', 'education'].includes(record.kind))
          throw new Error('Choose a project or education record.')
        const details: Record<string, string> = {}
        const keys =
          record.kind === 'project'
            ? ['skills', 'awards', 'link']
            : ['level', 'start', 'end', 'program', 'grade', 'scale', 'rank', 'classSize', 'awards']
        for (const key of keys) details[key] = text(record.details?.[key] ?? '', key, 2000, false)
        const previous = (
          a.type === 'editSuggestedRecord' ? s.suggestedRecords : s.profileRecords
        )?.find((r) => r.id === record.id)
        if (a.type === 'editSuggestedRecord' && !previous)
          throw new Error('Review the current résumé suggestions.')
        const entry = {
          origin: 'manual' as const,
          source: previous?.source,
          id: text(record.id, 'record ID', 150),
          kind: record.kind,
          title: text(record.title, 'title', 200),
          summary: text(record.summary, 'summary', 4000, false),
          details
        }
        if (a.type === 'editSuggestedRecord')
          s.suggestedRecords = [
            ...(s.suggestedRecords ?? []).filter((r) => r.id !== entry.id),
            entry
          ]
        else {
          s.profileRecords = [...(s.profileRecords ?? []).filter((r) => r.id !== entry.id), entry]
          staleMatches(s)
        }
        break
      }
      case 'archiveDays':
        if (!Number.isInteger(a.days) || a.days < 7 || a.days > 14)
          throw new Error('Choose 7–14 days.')
        s.archiveDays = a.days
        break
      case 'archive':
        if (typeof a.archived !== 'boolean') throw new Error('Invalid archive setting.')
        opportunity(s, a.id).archivedAt = a.archived ? now() : undefined
        opportunity(s, a.id).archiveSuppressed = !a.archived
        break
      case 'profile': {
        const previous = { ...s.profile, name: '', interests: [...s.profile.interests].sort() }
        const updated = validateProfile(a.profile)
        if (
          JSON.stringify(previous) !==
          JSON.stringify({ ...updated, name: '', interests: [...updated.interests].sort() })
        )
          staleMatches(s)
        s.profile = updated
        s.signature = text(a.signature, 'signature', 2000, false)
        break
      }
      case 'project':
        s.projects.push({
          id: randomUUID(),
          name: text(a.name, 'project name', 100),
          goal: text(a.goal, 'project goal', 2000),
          createdAt: now()
        })
        break
      case 'defaultAccount':
        account(s, a.id)
        s.defaultAccountId = a.id
        break
      case 'disconnect':
        if (syncTask || s.drafts.some((d) => d.accountId === a.id && d.status === 'sending'))
          throw new Error(
            'Wait for mail synchronization or sending to finish before disconnecting.'
          )
        {
          const old = account(s, a.id, true)
          const links = db().get<Record<string, string>>('account-links', 'mailboxes') ?? {}
          links[old.provider + ':' + old.email.trim().toLowerCase()] = old.id
          db().put('account-links', 'mailboxes', links)
        }
        db().remove('secrets', a.id)
        s.accounts = s.accounts.filter((x) => x.id !== a.id)
        if (s.defaultAccountId === a.id)
          s.defaultAccountId =
            s.accounts.find((a) => ['gmail', 'outlook'].includes(a.provider))?.id ?? ''
        break
      case 'automatic':
        if (typeof a.enabled !== 'boolean') throw new Error('Invalid automation setting.')
        s.automatic = a.enabled
        break
      case 'stage':
        applyStage(s, opportunity(s, a.id), a.stage, 'manual', 'Changed by you')
        break
      case 'undoStage': {
        const op = opportunity(s, a.id)
        const last = s.history.filter((x) => x.opportunityId === op.id).at(-1)
        if (!last) throw new Error('There is no stage change to undo.')
        applyStage(s, op, last.before, 'undo', 'Undid the previous stage change')
        break
      }
      case 'resumeAutomatic':
        opportunity(s, a.id).automatic = true
        break
      case 'notes': {
        const op = opportunity(s, a.id)
        op.notes = text(a.notes, 'notes', 10000, false)
        if (a.followUpAt && !Number.isFinite(Date.parse(a.followUpAt)))
          throw new Error('Choose a valid reminder date.')
        op.followUpAt = a.followUpAt
        op.followUpKind = a.followUpAt ? 'manual' : undefined
        break
      }
      case 'startFromMessage': {
        const m = s.messages.find((message) => message.id === a.messageId)
        const c = prospect(s, a.candidateId)
        if (!m || m.direction !== 'inbound' || m.from !== c.email)
          throw new Error('Choose the known sender of this received message.')
        account(s, m.accountId)
        if (m.opportunityId) break
        const op: Opportunity = {
          id: randomUUID(),
          candidateId: c.id,
          projectId: c.projectId,
          accountId: m.accountId,
          stage: 'Awaiting reply',
          automatic: true,
          notes: ''
        }
        s.opportunities.push(op)
        m.opportunityId = op.id
        applyStage(s, op, 'In progress', 'manual', 'Created by you from a received message', m)
        break
      }
      case 'assignMessage': {
        const m = s.messages.find((x) => x.id === a.messageId)
        const op = opportunity(s, a.opportunityId)
        if (!m || m.accountId !== op.accountId)
          throw new Error('Choose an opportunity from the same account.')
        const p = prospect(s, op.candidateId)
        if (m.from !== p.email && !m.to.includes(p.email))
          throw new Error('The correspondent does not match.')
        m.opportunityId = op.id
        if (m.direction === 'inbound' && !m.automatic) {
          stopNoResponseReminder(op)
          op.archivedAt = undefined
          op.needsReview = 'Reply linked manually; review its stage.'
        }
        break
      }
      case 'reviewProspect': {
        if (!['approved', 'passed'].includes(a.decision)) throw new Error('Choose Approve or Pass.')
        const person = prospect(s, a.id)
        if (a.decision === 'approved' && (!person.verified || !person.email))
          throw new Error('Verify this contact before approving.')
        person.reviewDecision = a.decision
        if (s.matchingPreferences?.learnFromFeedback) staleMatches(s, person.projectId)
        break
      }
      case 'blankDraft': {
        const c = prospect(s, a.candidateId)
        if (!c.verified || !c.email) throw new Error('Verify this contact before writing an email.')
        const pending = s.drafts.find(
          (d) =>
            d.candidateId === c.id && !d.opportunityId && ['draft', 'failed'].includes(d.status)
        )
        if (pending) return s
        s.drafts.push({
          id: randomUUID(),
          candidateId: c.id,
          projectId: c.projectId,
          accountId: s.defaultAccountId,
          to: c.email,
          subject: '',
          body: '',
          attachments: [],
          references: [],
          revision: 1,
          status: 'draft',
          createdAt: now(),
          updatedAt: now()
        })
        break
      }
      case 'draft': {
        const c = prospect(s, a.candidateId)
        if (!c.verified || !c.email) throw new Error('Verify this contact before writing an email.')
        const op = a.opportunityId ? opportunity(s, a.opportunityId) : undefined
        if (op && op.candidateId !== c.id)
          throw new Error('Opportunity does not match this person.')
        if (op && ['Rejection', 'Completed'].includes(op.stage))
          throw new Error('Reopen this opportunity before preparing a follow-up.')
        const pending = s.drafts.find(
          (x) =>
            x.candidateId === c.id &&
            x.opportunityId === op?.id &&
            ['draft', 'failed'].includes(x.status)
        )
        if (pending) return s
        const last = op
          ? s.messages
              .filter((x) => x.opportunityId === op.id)
              .sort((x, y) => x.at.localeCompare(y.at))
              .at(-1)
          : undefined
        const id = randomUUID()
        s.drafts.push({
          id,
          candidateId: c.id,
          opportunityId: op?.id,
          projectId: c.projectId,
          accountId: op?.accountId ?? s.defaultAccountId,
          to: c.email,
          subject: last
            ? /^re:/i.test(last.subject)
              ? last.subject
              : `Re: ${last.subject}`
            : `Question about ${s.profile.interests[0] ?? 'your research'}`,
          body: `Hello ${c.name},\n\n${op ? 'I wanted to follow up on our conversation.' : `I'm ${s.profile.name || '[your name]'}, a ${s.profile.education.toLowerCase()} student interested in ${s.profile.interests.join(', ') || '[your interests]'}. Do you accept student research volunteers?`}\n\n${s.signature || `Thank you,\n${s.profile.name}`}`,
          revision: 1,
          status: 'draft',
          attachments: [],
          references: last ? [...last.references, last.messageId].filter(Boolean) : [],
          inReplyTo: last?.messageId,
          createdAt: now(),
          updatedAt: now()
        })
        break
      }
      case 'restoreVersion': {
        const d = draft(s, a.id)
        editable(d, a.revision)
        const previous = (db().get<MailDraft[]>('draftVersions', d.id) ?? []).find(
          (v) => v.revision === a.versionRevision
        )
        if (!previous) throw new Error('This saved version is no longer available.')
        rememberDraft(d)
        d.subject = previous.subject
        d.body = previous.body
        d.attachments = structuredClone(previous.attachments)
        touch(d)
        break
      }
      case 'saveDraft': {
        const d = draft(s, a.draft.id)
        editable(d, a.draft.revision)
        const sender = a.draft.accountId ? account(s, a.draft.accountId) : undefined
        if (d.opportunityId && opportunity(s, d.opportunityId).accountId !== sender?.id)
          throw new Error('Replies must use the account associated with this opportunity.')
        rememberDraft(d)
        const ids = new Set(a.draft.attachments.map((x) => x.id))
        d.attachments = d.attachments.filter((x) => ids.has(x.id))
        d.accountId = sender?.id ?? ''
        d.subject = text(a.draft.subject, 'subject', 200, false)
        if (/[\r\n]/.test(d.subject)) throw new Error('Use a single-line subject.')
        d.body = text(a.draft.body, 'body', 20000, false)
        touch(d)
        break
      }
      default:
        throw new Error('Unsupported action.')
    }
    return save(s)
  })
}
// Keep workspace updates serialized with mail and outbox writes.
export function withSpaceStore<T>(task: (store: DeskStore) => T): Promise<T> {
  return serial(() => task(db()))
}

export function reachRuntime(): { directory: string; cache: { key: string; path: string } } {
  const keyId = 'directory-cache-key-v1'
  let key = db().get<string>('meta', keyId)
  if (!key) {
    key = randomBytes(32).toString('base64')
    db().put('meta', keyId, key)
  }
  return {
    directory: researchHelpers(),
    cache: { path: join(app.getPath('userData'), 'research-cache.db'), key }
  }
}

function researchHelpers(): string {
  return app.isPackaged ? join(resourcesPath(), 'reach') : helperDirectory(app.getAppPath())
}
async function addProspect(a: Extract<DeskAction, { type: 'addProspect' }>): Promise<DeskState> {
  const email = emailAddress(a.email)
  const sourceUrl = publicSource(a.sourceUrl)
  const name = text(a.name, 'name', 150)
  const institution = text(a.institution, 'institution', 200)
  let verified = false
  try {
    verified = await verifyFacultyProfile(
      researchHelpers(),
      await readUniversityPage(sourceUrl),
      sourceUrl,
      name,
      institution,
      email
    )
  } catch {
    /* Keep an unverified prospect editable; never claim verification. */
  }
  return serial(() => {
    const s = db().load()
    if (!s.projects.some((x) => x.id === a.projectId)) throw new Error('Choose a project.')
    const old = s.prospects.find(
      (x) =>
        x.projectId === a.projectId &&
        (x.email === email ||
          (x.name.toLowerCase() === a.name.toLowerCase() &&
            x.institution.toLowerCase() === a.institution.toLowerCase()))
    )
    const same =
      old &&
      old.sourceUrl === sourceUrl &&
      old.name === name &&
      old.institution === institution &&
      old.email === email
    const retainEvidence =
      same &&
      verified &&
      (!old.evidence || (old.evidence.emailConfirmed && old.evidence.roleConfirmed))
    const p: Prospect = {
      ...old,
      reviewDecision:
        same && (verified || old.reviewDecision === 'passed') ? old.reviewDecision : undefined,
      id: old?.id ?? randomUUID(),
      projectId: a.projectId,
      name,
      institution,
      email,
      sourceUrl,
      summary: retainEvidence
        ? old.summary
        : 'Added from a public source. Review the source before personalizing.',
      sourceExcerpt: retainEvidence ? old.sourceExcerpt : undefined,
      eligibility: retainEvidence ? old.eligibility : 'Not confirmed',
      evidence: retainEvidence ? old.evidence : undefined,
      directoryId: retainEvidence ? old.directoryId : undefined,
      directoryScore: retainEvidence ? old.directoryScore : undefined,
      directoryRole: retainEvidence ? old.directoryRole : undefined,
      directoryRegion: retainEvidence ? old.directoryRegion : undefined,
      directorySource: retainEvidence ? old.directorySource : undefined,
      publications: retainEvidence ? old.publications : undefined,
      verified,
      checkedAt: now(),
      origin: 'manual'
    }
    // Preserve the user's text. Any approval for the previous recipient is obsolete.
    if (old && (!same || !verified))
      for (const d of s.drafts) if (d.candidateId === old.id) reviews.delete(d.id)
    const changed = old && (old.verified !== verified || changedMatchEvidence(s, old, p))
    s.prospects = [...s.prospects.filter((x) => x.id !== p.id), p]
    if (changed) staleMatches(s, a.projectId)
    return save(s)
  })
}
function fromDirectory(row: ReachRow, projectId: string): Prospect {
  return {
    id: randomUUID(),
    projectId,
    name: row.name,
    institution: row.org,
    email: row.email,
    sourceUrl: row.website,
    origin: 'research',
    directorySource: row.source,
    summary: row.rationale,
    sourceExcerpt: row.evidence.excerpt || undefined,
    eligibility: row.evidence.eligibility,
    checkedAt: row.evidence.checkedAt,
    verified: row.evidence.emailConfirmed && row.evidence.roleConfirmed,
    evidence: row.evidence,
    directoryScore: row.score,
    directoryRole: row.evidence.roleConfirmed ? row.role : undefined,
    directoryRegion: row.region === 'Not listed' ? undefined : row.region,
    publications:
      row.evidence.paperTitle && row.evidence.paperUrl
        ? [{ title: row.evidence.paperTitle, url: row.evidence.paperUrl }]
        : undefined
  }
}

async function research(a: Extract<DeskAction, { type: 'research' }>): Promise<DeskState> {
  if (researchController) throw Error('A directory search is already running.')
  const controller = new AbortController()
  researchController = controller
  try {
    return await searchProject(a, controller.signal)
  } finally {
    if (researchController === controller) researchController = undefined
  }
}
async function searchProject(
  a: Extract<DeskAction, { type: 'research' }>,
  signal: AbortSignal
): Promise<DeskState> {
  let { state, revision } = await serial(() => {
    const store = db()
    return { revision: store.workspaceRevision, state: store.load() }
  })
  const criteria = {
    topics: text(a.query, 'keywords', 500, false),
    keywords: '',
    institution: text(a.institution, 'institution', 200, false),
    locations: text(a.location, 'location', 200, false),
    targets: text(a.targets ?? '', 'target people', 300, false),
    roles: text(a.role ?? 'Professor', 'target role', 100),
    remote: a.remote,
    sources: text(a.sources ?? 'Faculty directories', 'sources', 160),
    all: false
  }
  if (!criteria.topics && !criteria.targets) throw Error('Enter topics or target names.')
  if (!state.projects.some((p) => p.id === a.projectId)) throw Error('Choose a project.')
  const limit = a.limit ?? 20
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw Error('Choose 1–100 people.')
  const runtime = reachRuntime()
  const drafted = new Set(state.drafts.map((d) => d.candidateId))
  const seen = state.prospects
    .filter(
      (p) =>
        p.projectId === a.projectId &&
        p.email &&
        (!a.refresh || p.reviewDecision || p.origin !== 'research' || drafted.has(p.id))
    )
    .map((p) => createHash('sha256').update(p.email.toLowerCase().trim()).digest('hex'))
  const batch: SavedSearch = {
    id: randomUUID(),
    projectId: a.projectId,
    at: now(),
    query: criteria.topics,
    location: criteria.locations,
    institution: criteria.institution,
    role: criteria.roles,
    targets: criteria.targets,
    remote: a.remote,
    sources: criteria.sources,
    limit,
    candidateIds: [],
    status: 'running'
  }
  function contactIndex(s: DeskState): Map<string, Prospect> {
    return new Map(
      s.prospects.filter((p) => p.projectId === a.projectId).map((p) => [p.email.toLowerCase(), p])
    )
  }
  let byEmail = contactIndex(state)
  let lastUpdate = 0
  let lastContacts = 0
  let pendingNotify: NodeJS.Timeout | undefined
  function showContacts(): void {
    clearTimeout(pendingNotify)
    pendingNotify = undefined
    lastContacts = Date.now()
    notify()
  }
  const publish = async (ev: ReachEvent): Promise<void> => {
    if (signal.aborted) return
    // Coalesce telemetry, never delay a received contact.
    if (ev.type === 'progress' && Date.now() - lastUpdate < 250) return
    lastUpdate = Date.now()
    await serial(() => {
      if (signal.aborted) return
      const store = db()
      const { progress } = ev
      batch.progress = progress
      if (ev.type === 'done')
        batch.status =
          progress.stage === 'target'
            ? 'complete'
            : progress.stage === 'partial'
              ? 'partial'
              : progress.stage === 'budget'
                ? 'budget'
                : progress.stage === 'stopped'
                  ? 'stopped'
                  : 'complete'
      batch.providers = [
        { name: 'Directory APIs', status: 'Requests', count: progress.apiRequests },
        { name: 'University pages', status: 'Read', count: progress.pageReads },
        {
          name: 'Local cache',
          status: progress.persistent ? 'Reused' : 'Unavailable',
          count: progress.cacheHits
        },
        ...(progress.unavailable ?? []).map((name) => ({ name, status: 'Incomplete', count: 0 }))
      ]
      if (!ev.rows?.length) {
        store.put('searches', batch.id, batch)
        if (ev.type === 'done') showContacts()
        else notify()
        return
      }
      const rows = ev.rows
      const received: string[] = []
      store.transaction(() => {
        const currentRevision = store.workspaceRevision
        if (currentRevision !== revision) {
          state = store.load()
          revision = currentRevision
          byEmail = contactIndex(state)
        }
        const changes: Prospect[] = []
        let invalidate = false
        for (const row of rows) {
          if (batch.candidateIds.length + received.length >= limit) break
          const next = fromDirectory(row, a.projectId)
          const previous = byEmail.get(next.email)
          if (previous) {
            // No merging by surname. Preserve reviewed, manually edited and mailed records.
            if (
              !a.refresh ||
              previous.reviewDecision ||
              previous.origin !== 'research' ||
              previous.name !== next.name ||
              previous.institution !== next.institution ||
              batch.candidateIds.includes(previous.id) ||
              received.includes(previous.id) ||
              state.drafts.some((d) => d.candidateId === previous.id)
            )
              continue
            invalidate ||=
              previous.verified !== next.verified ||
              previous.directoryRole !== next.directoryRole ||
              changedMatchEvidence(state, previous, next)
            Object.assign(previous, { ...next, id: previous.id })
            changes.push(previous)
          } else {
            byEmail.set(next.email, next)
            state.prospects.push(next)
            changes.push(next)
          }
          received.push(previous?.id ?? next.id)
        }
        if (invalidate) {
          staleMatches(state, a.projectId)
          for (const p of state.prospects)
            if (p.projectId === a.projectId && p.match) store.put('prospects', p.id, p)
        }
        for (const p of changes) store.put('prospects', p.id, p)
        store.put('searches', batch.id, {
          ...batch,
          candidateIds: [...batch.candidateIds, ...received]
        })
      })
      batch.candidateIds.push(...received)
      // Commit every row immediately, then coalesce only the workspace refresh.
      const delay = 100 - (Date.now() - lastContacts)
      if (delay <= 0) showContacts()
      else pendingNotify ??= setTimeout(showContacts, delay)
    })
  }
  try {
    await runReach(
      runtime,
      criteria,
      { limit, seen, refresh: a.refresh, deeper: a.deeper },
      signal,
      publish
    )
    if (signal.aborted) throw Error('Search stopped. Received people remain saved.')
  } catch (error) {
    clearTimeout(pendingNotify)
    batch.status = signal.aborted ? 'stopped' : 'partial'
    await serial(() => {
      db().put('searches', batch.id, batch)
      notify()
    })
    if (signal.aborted) throw Error('Search stopped. Received people remain saved.')
    throw error
  }
  return getDesk()
}
async function matchProspects(
  a: Extract<DeskAction, { type: 'matchProspects' }>
): Promise<DeskState> {
  const state = await getDesk()
  if (!Array.isArray(a.candidateIds) || !a.candidateIds.length || a.candidateIds.length > 50)
    throw new Error('Choose up to 50 profiles to compare.')
  const people = a.candidateIds.map((id) => prospect(state, id))
  if (people.some((p) => p.projectId !== a.projectId))
    throw new Error('Choose profiles from this project.')
  const epoch = generation
  const input = prepareMatch(state, people, a.projectId)
  let cached: { version: string; at: string; values: MatchValue[] } | undefined
  try {
    cached = db().get('matchCache', input.fingerprint)
  } catch {
    /* Ignore a damaged optional cache; preserve the workspace. */
  }
  let values: MatchValue[] | undefined
  if (
    cached?.version === MATCH_VERSION &&
    Date.now() - Date.parse(cached.at) < 86400000 &&
    Array.isArray(cached.values) &&
    cached.values.length === people.length
  ) {
    const identities = new Set(cached.values.map((v) => v.id))
    if (
      identities.size === people.length &&
      input.candidates.every((c) => identities.has(c.identity)) &&
      cached.values.every(
        (v) =>
          Number.isFinite(v.score) &&
          v.score >= 0 &&
          v.score <= 100 &&
          typeof v.reason === 'string' &&
          !!v.reason.trim() &&
          typeof v.selected === 'boolean'
      )
    )
      values = input.candidates.map((c) => ({
        ...cached!.values.find((v) => v.id === c.identity)!,
        id: c.person.id
      }))
  }
  if (!values) values = await trackAi(() => matchWithEvidence(input))
  if (
    values.length !== people.length ||
    new Set(values.map((v) => v.id)).size !== people.length ||
    values.some(
      (v) =>
        !a.candidateIds.includes(v.id) ||
        !Number.isFinite(v.score) ||
        v.score < 0 ||
        v.score > 100 ||
        !v.reason?.trim()
    )
  )
    throw new Error('AI could not rank every profile. Existing matches are unchanged.')
  const completedValues = values
  return serial(() => {
    if (epoch !== generation) throw new Error('Matching canceled.')
    const latest = db().load()
    const livePeople = a.candidateIds.map((id) => prospect(latest, id))
    if (prepareMatch(latest, livePeople, a.projectId).fingerprint !== input.fingerprint)
      throw new Error(
        'Your profile or faculty evidence changed during matching. Existing matches are unchanged; compare again.'
      )

    let selected = 0
    for (const value of completedValues) {
      if (
        !value ||
        typeof value.id !== 'string' ||
        !a.candidateIds.includes(value.id) ||
        !Number.isFinite(value.score) ||
        typeof value.reason !== 'string'
      )
        continue
      const p = prospect(latest, value.id)
      const choose = value.selected === true && p.verified && !!p.email && selected < 3
      if (choose) selected++
      p.match = {
        score: Math.round(Math.max(0, Math.min(100, value.score))),
        reason: text(value.reason, 'match explanation', 1000),
        selected: choose,
        at: now(),
        stale: false,
        version: MATCH_VERSION
      }
    }
    const saved = save(latest)
    try {
      db().put('matchCache', input.fingerprint, {
        version: MATCH_VERSION,
        at: now(),
        values: input.candidates.map((c) => ({
          ...completedValues.find((v) => v.id === c.person.id)!,
          id: c.identity
        }))
      })
      const keys = db().get<string[]>('matchCache', 'index') ?? []
      const next = [...keys.filter((k) => k !== input.fingerprint), input.fingerprint]
      for (const key of next.slice(0, -50)) db().remove('matchCache', key)
      db().put('matchCache', 'index', next.slice(-50))
    } catch {
      /* A cache failure must not turn a successfully saved ranking into an error. */
    }
    return saved
  })
}
async function rewrite(a: Extract<DeskAction, { type: 'rewrite' }>): Promise<DeskState> {
  const s = await getDesk()
  const d = draft(s, a.id)
  editable(d, a.revision)
  const c = prospect(s, d.candidateId)
  const epoch = generation
  const prompt = rewritePrompt(s, d, c, a.instruction)
  const result = parseRewrite(await askAi(prompt))
  return serial(() => {
    if (epoch !== generation) throw new Error('Draft generation canceled.')
    const state = db().load()
    const live = draft(state, a.id)
    editable(live, a.revision)
    if (rewritePrompt(state, live, prospect(state, live.candidateId), a.instruction) !== prompt)
      throw new Error(
        'The conversation or profile changed. Review the latest details and try again.'
      )
    rememberDraft(live)
    live.subject = result.subject
    live.body = result.body
    touch(live)
    return save(state)
  })
}
async function attach(a: Extract<DeskAction, { type: 'attach' }>): Promise<DeskState> {
  const selected = await dialog.showOpenDialog({
    properties: ['openFile', 'multiSelections'],
    title: 'Attach documents to this draft'
  })
  if (selected.canceled) return getDesk()
  const files: { id: string; name: string; size: number; sha256: string; data: string }[] = []
  let total = 0
  for (const path of selected.filePaths) {
    const info = await stat(path)
    total += info.size
    if (!info.isFile() || total > 10 * 1024 * 1024)
      throw new Error('Choose files totaling at most 10 MB.')
    const data = await readFile(path)
    files.push({
      id: randomUUID(),
      name: basename(path),
      size: data.length,
      sha256: createHash('sha256').update(data).digest('hex'),
      data: data.toString('base64')
    })
  }
  return serial(() => {
    const s = db().load()
    const d = draft(s, a.id)
    editable(d, a.revision)
    if (d.attachments.reduce((n, x) => n + x.size, 0) + total > 10 * 1024 * 1024)
      throw new Error('Attachments must total at most 10 MB.')
    for (const f of files) {
      db().put('attachments', f.id, { data: f.data })
      d.attachments.push({ id: f.id, name: f.name, size: f.size, sha256: f.sha256 })
    }
    touch(d)
    return save(s)
  })
}
async function send(a: Extract<DeskAction, { type: 'send' }>): Promise<DeskState> {
  const prepared = await serial(() => {
    const s = db().load()
    const d = draft(s, a.id)
    editable(d, a.revision)
    const sender = account(s, d.accountId)
    const review = reviews.get(d.id)
    if (
      !review ||
      review.expires < Date.now() ||
      review.fingerprint !== a.reviewToken + ':' + draftFingerprint(d, sender.email)
    )
      throw new Error('Review the exact current message before sending.')
    const c = prospect(s, d.candidateId)
    if (!c.verified) throw new Error('Contact verification is required.')
    if (emailAddress(d.to) !== c.email)
      throw new Error('The recipient changed. Create a new draft.')
    if (c.origin === 'test') throw Error('Choose a contact with a verified source.')
    d.status = 'sending'
    d.updatedAt = now()
    db().put('sendAttempts', `${d.id}:${d.revision}`, { draft: d, from: sender.email, at: now() })
    save(s)
    reviews.delete(d.id)
    return { draft: structuredClone(d), sender }
  })
  let receipt: string | undefined
  let error: string | undefined
  let uncertain = false
  try {
    receipt = await submitMail(db(), prepared.sender, prepared.draft)
  } catch (e) {
    error = e instanceof Error ? e.message : 'Send failed'
    uncertain = !(e instanceof SubmissionError) || e.uncertain
  }
  return serial(() => {
    const s = db().load()
    const d = draft(s, a.id)
    d.status = receipt ? 'sent' : uncertain ? 'unknown' : 'failed'
    d.error = error
    d.receipt = receipt
    d.updatedAt = now()
    if (receipt) {
      recordOutbound(s, d, prepared.sender)
      if (db().get('sentCopyPending', d.id))
        account(s, d.accountId).health =
          'Provider accepted. Sent-copy repair is pending; do not resend.'
    }
    return save(s)
  })
}
function recordOutbound(s: DeskState, d: MailDraft, a: Account): void {
  let op = d.opportunityId ? s.opportunities.find((x) => x.id === d.opportunityId) : undefined
  if (!op) {
    op = {
      id: randomUUID(),
      candidateId: d.candidateId,
      projectId: d.projectId,
      accountId: a.id,
      stage: 'Awaiting reply',
      automatic: true,
      notes: ''
    }
    s.opportunities.push(op)
    d.opportunityId = op.id
  }
  const messageId = `<${d.id}@outreachmaxx.local>`
  if (
    !s.messages.some((x) => x.accountId === a.id && x.draftId === d.id) &&
    !['Rejection', 'Completed'].includes(op.stage) &&
    op.followUpKind !== 'manual' &&
    !s.messages.some((x) => x.opportunityId === op.id && x.direction === 'inbound' && !x.automatic)
  ) {
    op.followUpAt = new Date(Date.parse(d.updatedAt) + 7 * 86400000).toISOString()
    op.followUpKind = 'no-response'
  }
  if (!s.messages.some((x) => x.accountId === a.id && x.messageId === messageId))
    s.messages.push({
      id: randomUUID(),
      accountId: a.id,
      providerId: `local:${d.id}`,
      messageId,
      from: a.email,
      to: [d.to],
      subject: d.subject,
      body: d.body,
      at: d.updatedAt,
      direction: 'outbound',
      references: d.references,
      inReplyTo: d.inReplyTo,
      opportunityId: op.id,
      draftId: d.id,
      automatic: false,
      attachmentNames: d.attachments.map((x) => x.name)
    })
}
export function syncMail(): Promise<DeskState> {
  if (syncTask) return syncTask
  syncTask = doSync().finally(() => {
    syncTask = undefined
  })
  return syncTask
}
async function doSync(): Promise<DeskState> {
  const initial = await getDesk()
  const epoch = generation
  const classifyIds: string[] = []
  for (const a of initial.accounts) {
    if (epoch !== generation) break
    try {
      if (!['gmail', 'outlook'].includes(a.provider)) continue
      if ((db().get<number>('syncRetryAt', a.id) ?? 0) > Date.now()) continue
      const contacts = new Set(
        initial.prospects
          .filter(
            (c) =>
              c.origin !== 'test' &&
              initial.drafts.some(
                (d) =>
                  d.candidateId === c.id &&
                  d.accountId === a.id &&
                  ['sent', 'unknown', 'sending'].includes(d.status)
              )
          )
          .map((c) => c.email)
      )
      if (!contacts.size) continue
      const secret = await credential(db(), a)
      const checkpoints = db().get<Record<string, Checkpoint>>('checkpoints', a.id) ?? {}
      const batches =
        a.provider === 'outlook'
          ? syncOutlook(secret.session, a, contacts, checkpoints)
          : syncGmail(
              secret.session,
              a,
              contacts,
              new Set(initial.messages.filter((m) => m.accountId === a.id).map((m) => m.providerId))
            )
      for await (const batch of batches) {
        if (epoch !== generation) break
        await serial(() => {
          const s = db().load()
          if (!s.accounts.some((x) => x.id === a.id)) return
          for (const m of batch.messages) {
            const d = s.drafts.find(
              (x) =>
                x.accountId === a.id &&
                (m.draftId === x.id || m.messageId === `<${x.id}@outreachmaxx.local>`)
            )
            if (
              d &&
              m.direction === 'outbound' &&
              ['sending', 'unknown', 'sent'].includes(d.status)
            ) {
              d.status = 'sent'
              d.error = undefined
              d.receipt = m.providerId
              recordOutbound(s, d, a)
              const existing = s.messages.find((x) => x.accountId === a.id && x.draftId === d.id)
              if (existing) {
                existing.providerId = m.providerId
                existing.messageId = m.messageId || existing.messageId
                continue
              }
            }
            if (ingest(s, m) && m.direction === 'inbound' && !m.automatic && m.opportunityId)
              classifyIds.push(m.id)
          }
          for (const pending of s.messages.filter(
            (x) => x.accountId === a.id && !x.opportunityId
          )) {
            const op = matchingOpportunity(s, pending)
            if (op) {
              pending.opportunityId = op.id
              if (pending.direction === 'inbound' && !pending.automatic) {
                stopNoResponseReminder(op)
                op.archivedAt = undefined
                op.needsReview = 'New reply to review'
                classifyIds.push(pending.id)
              }
            }
          }
          save(s)
          // Advance only after messages are durable. A crash between these writes safely replays/deduplicates.
          checkpoints[batch.folder] = batch.checkpoint
          db().put('checkpoints', a.id, checkpoints)
        })
      }
      await serial(() => {
        const s = db().load()
        const current = s.accounts.find((x) => x.id === a.id)
        if (current) {
          current.health = 'Connected'
          current.lastSync = now()
          save(s)
        }
      })
    } catch (e) {
      if (e instanceof ProviderSyncError && e.retryAt) db().put('syncRetryAt', a.id, e.retryAt)
      await serial(() => {
        const s = db().load()
        const current = s.accounts.find((x) => x.id === a.id)
        if (current) {
          current.health = e instanceof Error ? e.message : 'Sync failed'
          save(s)
        }
      })
    }
  }
  for (const id of classifyIds) {
    if (epoch !== generation) break
    await classify(id)
  }
  return getDesk()
}
async function classify(id: string): Promise<void> {
  const s = await getDesk()
  const m = s.messages.find((x) => x.id === id)
  const op = m?.opportunityId ? s.opportunities.find((x) => x.id === m.opportunityId) : undefined
  if (
    !m ||
    !op ||
    !s.automatic ||
    // Spaces sorts its replies on the device. Choosing a drafting provider
    // does not give permission to forward this conversation to another provider.
    s.messages.some(
      (message) => message.opportunityId === op.id && message.draftId?.startsWith('spaces-')
    ) ||
    !op.automatic ||
    m.automatic ||
    ['Rejection', 'Completed'].includes(op.stage)
  )
    return
  try {
    const latestText = newMessageText(m.body)
    if (!latestText) return
    const result = parseClassification(
      await askAi(classificationPrompt(op.stage, latestText)),
      latestText,
      op.stage
    )
    if (!result) return
    await serial(() => {
      const state = db().load()
      const current = opportunity(state, op.id)
      const latest = state.messages
        .filter((x) => x.opportunityId === op.id && x.direction === 'inbound' && !x.automatic)
        .sort((a, b) => a.at.localeCompare(b.at))
        .at(-1)
      if (
        state.automatic &&
        current.automatic &&
        current.stage === op.stage &&
        latest?.id === m.id
      ) {
        if (result.stage !== current.stage)
          applyStage(
            state,
            current,
            result.stage!,
            'automatic',
            text(result.reason, 'classification reason', 1000),
            { ...m, body: result.evidence }
          )
        else current.needsReview = undefined
        save(state)
      }
    })
  } catch {
    /* AI failure leaves a visible review item; mail remains usable without AI. */
  }
}
