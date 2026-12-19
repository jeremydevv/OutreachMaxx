import { jobSources } from '../../../preload/boards'
import type { IconLabel } from './spaceIcons'
import type { ContactExtras } from './contactData'
import { personalCopy, outreach, type Education, type Highlight } from './education'
export const goals = ['Research', 'Internship', 'Job'] as const
export type Goal = (typeof goals)[number]
export const modes = ['Manual', 'Assisted', 'Automatic'] as const
export type Mode = (typeof modes)[number]
export const stages = ['Email sent', 'Pending', 'Accepted', 'Declined', 'Archived'] as const
export type Stage = (typeof stages)[number]
export type Decision = 'Ready' | 'Needs review' | 'Skipped'
export const decisionList: Decision[] = ['Ready', 'Needs review', 'Skipped']
export const providers = ['Gmail', 'Outlook'] as const
export type Provider = (typeof providers)[number]
export type AccountId = Provider | `${Provider}:${string}`
export function service(id: AccountId): Provider {
  return id.startsWith('Gmail') ? 'Gmail' : 'Outlook'
}
export function address(id: AccountId): string {
  if (!id.includes(':') || id.endsWith(':')) return 'Choose an account'
  return id.slice(id.indexOf(':') + 1)
}
export function accountId(provider: Provider, email: string): AccountId {
  const clean = email.trim().toLowerCase()
  return `${provider}:${clean}`
}
export function suggestedSender(p: Contact, accounts: AccountId[]): AccountId | undefined {
  if (p.messages.length) return
  const domain = p.email.toLowerCase().split('@')[1]
  const shared = [
    'example.com',
    'example.org',
    'gmail.com',
    'googlemail.com',
    'icloud.com',
    'me.com',
    'mac.com',
    'yahoo.com',
    'outlook.com',
    'hotmail.com',
    'live.com',
    'msn.com',
    'proton.me',
    'protonmail.com',
    'aol.com',
    'fastmail.com'
  ]
  return accounts.find((a) => {
    const host = address(a).toLowerCase().split('@')[1]
    if (!host || !domain || shared.includes(host)) return false
    if (shared.includes(domain)) return false
    return host === domain || host.endsWith('.' + domain) || domain.endsWith('.' + host)
  })
}
export const roles = {
  Research: [
    'Professors',
    'Researchers',
    'PhD students',
    'Doctors',
    'Lab directors',
    'Principal investigators',
    'Postdoctoral fellows',
    'Research coordinators',
    'Research assistants',
    'Department chairs',
    'Scientists',
    'Faculty mentors'
  ],
  Internship: [
    'Internship coordinators',
    'Recruiters',
    'Team leads',
    'Campus recruiters',
    'Early careers managers',
    'Program directors',
    'Hiring managers',
    'Engineers',
    'Founders',
    'Mentors'
  ],
  Job: [
    'Hiring managers',
    'Recruiters',
    'Team leads',
    'Engineering managers',
    'Directors',
    'Founders',
    'Talent partners',
    'Department heads',
    'HR managers',
    'Alumni'
  ]
}
export const levels = ['High school', 'Undergraduate', 'Graduate', 'Professional']
export const sources = {
  Research: ['Faculty directories', 'Lab websites', 'Publications'],
  Internship: jobSources,
  Job: jobSources
}
export interface Criteria {
  icon?: IconLabel
  name: string
  goal: Goal
  topics: string
  role: string
  location: string
  source: string
  level: string
}
export interface Filters {
  keywords: string
  region: string
  organization: string
  minScore: number
  roles?: string
  sources?: string
  exclude?: string
  allTerms?: boolean
  newOnly?: boolean
  perOrg?: number
}
export const noFilters: Filters = { keywords: '', region: '', organization: '', minScore: 0 }
export interface Batch {
  criteria?: import('../../../preload/reach').ReachCriteria
  progress?: import('../../../preload/reach').ReachProgress
  id: string
  filters: Filters
  name: string
  mode: Mode
  date: number
  size: number
  publicSearch?: boolean
  error?: string
  stopped?: boolean
  seen?: number
}
export interface Message {
  automatic?: boolean
  recordId?: string
  deliveryId?: string
  held?: boolean
  body: string
  subject: string
  at: number
  incoming: boolean
  sender: AccountId
  attachment?: string
  attachmentFile?: File
}
export type Draft = Omit<Message, 'at' | 'incoming'>
export interface Contact extends ContactExtras {
  threadId?: string
  sourceKey?: string
  verified?: boolean
  publicChecked?: number
  photoEdited?: boolean
  sourceIdentity?: import('../../../preload/spaces').SpaceIdentity
  evidence?: import('../../../preload/reach').Evidence
  fingerprint?: string
  sender?: AccountId
  id: string
  batchId: string
  name: string
  org: string
  email: string
  role: string
  area: string
  region: string
  source: string
  score: number
  rationale: string
  previous?: string
  decision: Decision
  notes: string
  tags: string[]
  draft?: Draft
  draftIssue?: string
  messages: Message[]
  unread: boolean
  pendingDecision?: 'Accepted' | 'Declined'
  stage?: Stage
  priorStage?: Stage
  manual?: boolean
  followUp?: string
  keepActive?: boolean
}
export interface Space extends Criteria {
  id: string
  batches: Batch[]
  people: Contact[]
  mode: Mode
  size: number
  pending?: { filters: Filters; mode: Mode; amount: string }
}
export interface Profile extends Education {
  resume?: File
  name: string
  interests: string
  projects: string
  signature: string
  skills?: string
  otherSchools?: Education[]
  draftFields?: Highlight[]
}
export interface Preferences {
  chatgpt: boolean
  accounts: AccountId[]
  sender: AccountId
  sorting: boolean
  archiveDays: number
  contactDrawer?: boolean
  provider?:
    'ChatGPT' | 'OpenAI API' | 'Claude' | 'Apple Intelligence' | 'OpenRouter' | 'Local model'
  autoDetails?: boolean
  theme?: 'Light' | 'Dark' | 'System'
  revealDecisions?: boolean
  markRead?: boolean
  compact?: boolean
  suggestAccount?: boolean
}
export interface Workspace {
  spaces: Space[]
  profile: Profile
  prefs: Preferences
}
export const pages = [
  'Home',
  'Reach',
  'New Space',
  'Contacts',
  'Drafts',
  'Inbox',
  'Sent',
  'Status',
  'Profile',
  'Settings'
] as const
export type Page = (typeof pages)[number]
export interface Destination {
  page: Page
  space?: string
  person?: string
  batch?: string
  tag?: string
  decision?: Decision
  selection?: string[]
}
export function makeCriteria(goal: Goal, level: string): Criteria {
  return {
    name: '',
    goal,
    topics: '',
    role: roles[goal][0],
    level: level || 'Undergraduate',
    location: 'United States',
    source: sources[goal][0]
  }
}
export function newSpace(id: string, criteria: Criteria): Space {
  return { ...criteria, id, people: [], batches: [], mode: 'Assisted', size: 20 }
}
export function count(n: number, single: string, multiple = single + 's'): string {
  return n + ' ' + (n === 1 ? single : multiple)
}
export function initials(name: string): string {
  const words = name.trim().split(/\s+/)
  return (
    (
      (words[0]?.charAt(0) ?? '') + (words.length > 1 ? words[words.length - 1].charAt(0) : '')
    ).toUpperCase() || '?'
  )
}
export function dateLabel(at: number, showTime = false): string {
  const date = new Date(at)
  const today = new Date()
  if (date.toDateString() === today.toDateString())
    return showTime
      ? date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
      : 'Today'
  today.setDate(today.getDate() - 1)
  if (date.toDateString() === today.toDateString()) return 'Yesterday'
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}
export function localDateKey(date: Date): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
  ].join('-')
}
export function reminderLabel(iso: string): string {
  const date = new Date(iso + 'T12:00:00')
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  if (iso === localDateKey(tomorrow)) return 'Tomorrow'
  return dateLabel(date.getTime())
}
export function lastMessage(p: Contact): Message | undefined {
  return p.messages.at(-1)
}
function lastInDirection(p: Contact, incoming: boolean): Message | undefined {
  for (let i = p.messages.length - 1; i >= 0; i--) {
    if (p.messages[i].incoming === incoming) return p.messages[i]
  }
  return undefined
}
export function lastIncoming(p: Contact): Message | undefined {
  return lastInDirection(p, true)
}
export function lastOutgoing(p: Contact): Message | undefined {
  return lastInDirection(p, false)
}
export function revealDecision(p: Contact): Contact {
  return p.pendingDecision ? { ...p, stage: p.pendingDecision, pendingDecision: undefined } : p
}

export function needsReply(p: Contact): boolean {
  return (
    !p.pendingDecision &&
    !lastMessage(p)?.automatic &&
    !!lastMessage(p)?.incoming &&
    !['Archived', 'Declined'].includes(p.stage || '')
  )
}
function searchTerms(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean)
}

export function matchText(values: string[], query: string): boolean {
  const terms = searchTerms(query)
  if (!terms.length) return true
  const haystack = values.join(' ').toLowerCase()
  return terms.every((term) => haystack.includes(term))
}

function contactFields(p: Contact): string[] {
  return [
    p.name,
    p.email,
    p.org,
    p.area,
    p.region,
    p.role,
    p.source,
    p.phone || '',
    p.department || '',
    p.otherEmail || '',
    p.website || '',
    p.linkedIn || '',
    p.history || '',
    ...p.tags
  ]
}

export function contactMatches(p: Contact, q: string): boolean {
  return !q || matchText(contactFields(p), q)
}

// An index belongs to one immutable list in one mounted Contacts view.
// Allocate the text only on the first real query. Replacing a contact,
// refreshing the batch or switching Spaces creates a fresh list and index.
export function contactFilter(people: Contact[]): (query: string, tag: string) => Contact[] {
  let text: string[] | undefined
  return (query, tag) => {
    const terms = searchTerms(query)
    if (!terms.length) return tag ? people.filter((p) => p.tags.includes(tag)) : people
    const fields = (text ??= people.map((p) => contactFields(p).join(' ').toLowerCase()))
    return people.filter(
      (p, i) => (!tag || p.tags.includes(tag)) && terms.every((term) => fields[i].includes(term))
    )
  }
}

export function stageChange(p: Contact, stage: Stage): Contact {
  if (stage === p.stage) return p
  return {
    ...p,
    stage,
    priorStage: stage === 'Archived' ? p.stage : undefined,
    manual:
      stage === 'Archived' || (p.stage === 'Archived' && stage === restoreStage(p))
        ? p.manual
        : true,
    keepActive: p.stage === 'Archived' ? true : p.keepActive,
    unread: stage === 'Archived' ? false : p.unread
  }
}
export function restoreStage(p: Contact): Stage {
  return p.priorStage ?? (lastIncoming(p) ? 'Pending' : 'Email sent')
}
export function classify(m: Mode, score: number, previous?: string): Decision {
  if (previous || m === 'Manual') return 'Needs review'
  return m === 'Automatic' || score >= 85 ? 'Ready' : 'Needs review'
}
export type Facet = Exclude<keyof Filters, 'keywords'>
export const filterKeys: Facet[] = [
  'region',
  'organization',
  'roles',
  'sources',
  'minScore',
  'exclude',
  'allTerms',
  'newOnly',
  'perOrg'
]
export function filterLabel(k: Facet, filters: Filters): string {
  switch (k) {
    case 'minScore':
      return 'Match ≥ ' + filters.minScore
    case 'perOrg':
      return 'Up to ' + filters.perOrg + ' per organization'
    case 'newOnly':
      return 'New across Spaces'
    case 'allTerms':
      return 'All keywords'
    case 'exclude':
      return 'Exclude ' + filters.exclude
    default:
      return filters[k] || ''
  }
}
export function filterLabels(f: Filters): string[] {
  return [f.keywords, ...filterKeys.filter((k) => f[k]).map((k) => filterLabel(k, f))].filter(
    Boolean
  )
}
export function newDraft(
  p: Contact,
  space: Space,
  profile: Profile,
  sender: AccountId,
  generate = true
): Draft {
  const reply = lastMessage(p)
  const sign = profile.signature.trim() || profile.name
  const lastName = p.name.trim().split(/\s+/).at(-1)
  const name = /\bprofessor\b/i.test(p.role)
    ? 'Professor ' + lastName
    : p.role === 'Doctor'
      ? 'Dr. ' + lastName
      : p.name.trim().split(/\s+/)[0]
  const opening = 'Hello ' + name + ',\n\n'
  const closing = '\n\nBest,\n' + sign
  if (reply)
    return {
      subject: 'Re: ' + reply.subject.replace(/^Re:\s*/i, ''),
      body: '',
      sender: reply.sender
    }
  const from = p.sender ?? sender
  if (!generate) return { sender: from, subject: '', body: '' }
  const audience = { person: p, goal: space.goal }
  const { subject, connection, request } = outreach(audience)
  const { background, intro } = personalCopy(profile, audience)
  return {
    subject,
    sender: from,
    body:
      opening +
      intro +
      ' ' +
      connection +
      '\n\n' +
      (background ? background + ' ' : '') +
      request +
      closing
  }
}
// Directory contacts need attributable evidence even when the user selects a whole batch.
// Existing correspondence and ordinary offline samples have their own workflow.
export function canApproveContact(p: Contact): boolean {
  if (p.verified === false) return false
  if (!p.evidence) return true
  return (
    p.evidence.emailConfirmed &&
    p.evidence.roleConfirmed &&
    !p.fieldOrigins?.name &&
    !p.fieldOrigins?.org &&
    !p.fieldOrigins?.role &&
    !p.fieldOrigins?.website
  )
}
export function draftReady(p: Contact, prefs: Preferences): boolean {
  return !!(
    !p.draft?.held &&
    (p.messages.length || canApproveContact(p)) &&
    p.draft?.subject.trim() &&
    p.draft.body.trim() &&
    (!p.draft.attachment || !!p.draft.attachmentFile) &&
    prefs.accounts.includes(p.draft.sender) &&
    (!lastMessage(p) || lastMessage(p)?.sender === p.draft.sender)
  )
}
/** Only untouched, unanswered outreach can age out. Restoring a thread keeps it until the next send. */
export function archiveInactive(workspace: Workspace, now: number): Workspace {
  if (!workspace.prefs.archiveDays) return workspace
  const cutoff = now - workspace.prefs.archiveDays * 86400000
  return {
    ...workspace,
    spaces: workspace.spaces.map((space) => ({
      ...space,
      people: space.people.map((person) => {
        if (
          person.stage !== 'Email sent' ||
          person.manual ||
          person.keepActive ||
          person.followUp ||
          person.draft ||
          lastIncoming(person)
        )
          return person
        const sent = lastOutgoing(person)
        return sent && sent.at <= cutoff ? stageChange(person, 'Archived') : person
      })
    }))
  }
}

export function tagTone(name: string): string {
  if (['interview', 'mentor'].includes(name.toLowerCase())) return 'purple'
  if (name.toLowerCase() === 'priority') return 'amber'
  if (['follow up', 'referral'].includes(name.toLowerCase())) return 'green'
  return 'blue'
}
