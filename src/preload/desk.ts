import type { Candidate, Profile } from './outreach'

export type Stage = 'Awaiting reply' | 'In progress' | 'Accepted' | 'Completed' | 'Rejection'
export type MailProvider = 'outlook' | 'gmail'
export interface Account {
  id: string
  // Retain legacy account metadata for history and explicit disconnection only.
  provider: MailProvider | 'icloud'
  email: string
  login?: string
  health: string
  lastSync?: string
}
export interface Project {
  id: string
  name: string
  goal: string
  createdAt: string
}
export interface Prospect extends Candidate {
  directoryRole?: string
  directoryRegion?: string
  directoryScore?: number
  evidence?: import('./reach').Evidence
  reviewDecision?: 'approved' | 'passed'

  projectId: string
  origin?: 'research' | 'manual' | 'test'
  directoryId?: string
  publications?: { title: string; url: string; year?: number }[]
  directorySource?: string
  match?: {
    score: number
    reason: string
    at: string
    selected: boolean
    stale?: boolean
    version?: string
  }
  phone?: string
  phoneSource?: string
}
export interface ProfileRecord {
  origin?: 'manual' | 'document'
  source?: { materialId: string; quote: string }

  id: string
  kind: 'project' | 'education'
  title: string
  summary: string
  details: Record<string, string>
}
export interface Opportunity {
  archiveSuppressed?: boolean
  archivedAt?: string

  id: string
  candidateId: string
  projectId: string
  accountId: string
  stage: Stage
  automatic: boolean
  notes: string
  followUpAt?: string
  followUpKind?: 'no-response' | 'manual'
  needsReview?: string
}
export interface StageChange {
  id: string
  opportunityId: string
  before: Stage
  after: Stage
  origin: 'automatic' | 'manual' | 'undo'
  messageId?: string
  excerpt?: string
  reason: string
  at: string
  version: string
}
export interface Attachment {
  id: string
  name: string
  size: number
  sha256: string
}
export interface MailDraft {
  id: string
  candidateId: string
  opportunityId?: string
  accountId: string
  projectId: string
  to: string
  subject: string
  body: string
  attachments: Attachment[]
  revision: number
  status: 'draft' | 'sending' | 'sent' | 'failed' | 'unknown'
  createdAt: string
  updatedAt: string
  inReplyTo?: string
  references: string[]
  error?: string
  receipt?: string
}
export interface MailMessage {
  id: string
  accountId: string
  providerId: string
  messageId: string
  from: string
  to: string[]
  subject: string
  body: string
  at: string
  direction: 'inbound' | 'outbound'
  inReplyTo?: string
  references: string[]
  opportunityId?: string
  draftId?: string
  automatic: boolean
  attachmentNames: string[]
}
export interface Chat {
  id: string
  projectId: string
  candidateId?: string
  title: string
  turns: { role: 'user' | 'assistant'; text: string; at: string }[]
}
export interface ContextMaterial {
  id: string
  name: string
  size: number
  sha256: string
  addedAt: string
  text: string
  truncated: boolean
}
export interface ContextFact {
  id: string
  category: string
  text: string
  materialId: string
  quote: string
  approved: boolean
}
export interface SavedSearch {
  sources?: string
  limit?: number
  progress?: import('./reach').ReachProgress
  status?: 'running' | 'complete' | 'stopped' | 'partial' | 'budget'
  id: string
  projectId: string
  query: string
  location: string
  institution: string
  remote: boolean
  at: string
  candidateIds: string[]
  targets?: string
  role?: string
  cacheKey?: string
  providers?: { name: string; status: string; count: number }[]
}
export interface DeskState {
  matchingPreferences?: { prioritizedProjectIds: string[]; learnFromFeedback: boolean }

  suggestedRecords?: ProfileRecord[]
  lastImportedMaterialIds?: string[]
  profileRecords?: ProfileRecord[]
  archiveDays?: number

  profile: Profile
  materials: ContextMaterial[]
  contextFacts: ContextFact[]
  signature: string
  defaultAccountId: string
  automatic: boolean
  aiModel: string
  projects: Project[]
  prospects: Prospect[]
  opportunities: Opportunity[]
  drafts: MailDraft[]
  messages: MailMessage[]
  history: StageChange[]
  accounts: Account[]
  chats: Chat[]
  searches: SavedSearch[]
}
export type DeskAction =
  | { type: 'extractRecords'; materialIds: string[] }
  | { type: 'approveRecords'; ids: string[] }
  | { type: 'editSuggestedRecord'; record: ProfileRecord }
  | {
      type: 'matchingPreferences'
      projectId: string
      topics: string[]
      goal: string
      prioritizedProjectIds: string[]
      learnFromFeedback: boolean
    }
  | { type: 'stopResearch' }
  | { type: 'reviewProspect'; id: string; decision: 'approved' | 'passed' }
  | { type: 'blankDraft'; candidateId: string }
  | { type: 'profileRecord'; record: ProfileRecord }
  | { type: 'archiveDays'; days: number }
  | { type: 'archive'; id: string; archived: boolean }
  | { type: 'profile'; profile: Profile; signature: string }
  | { type: 'importMaterials' }
  | { type: 'buildContext' }
  | { type: 'approveContext'; ids: string[] }
  | { type: 'matchProspects'; projectId: string; candidateIds: string[] }
  | { type: 'batchDraft'; projectId: string; candidateIds: string[] }
  | { type: 'project'; name: string; goal: string }
  | { type: 'defaultAccount'; id: string }
  | { type: 'disconnect'; id: string }
  | { type: 'connectOauth'; provider: 'gmail' | 'outlook' }
  | {
      type: 'addProspect'
      projectId: string
      name: string
      institution: string
      email: string
      sourceUrl: string
    }
  | {
      type: 'research'
      projectId: string
      query: string
      location: string
      institution: string
      remote: boolean
      targets?: string
      role?: string
      limit?: number
      sources?: string
      deeper?: boolean
      refresh?: boolean
    }
  | { type: 'saveDraft'; draft: MailDraft }
  | { type: 'restoreVersion'; id: string; revision: number; versionRevision: number }
  | { type: 'draft'; candidateId: string; opportunityId?: string }
  | { type: 'rewrite'; id: string; revision: number; instruction: string }
  | { type: 'attach'; id: string; revision: number }
  | { type: 'send'; id: string; revision: number; reviewToken: string }
  | { type: 'stage'; id: string; stage: Stage }
  | { type: 'undoStage'; id: string }
  | { type: 'resumeAutomatic'; id: string }
  | { type: 'automatic'; enabled: boolean }
  | { type: 'notes'; id: string; notes: string; followUpAt?: string }
  | { type: 'assignMessage'; messageId: string; opportunityId: string }
  | { type: 'startFromMessage'; messageId: string; candidateId: string }
export interface DeskApi {
  getDesk(): Promise<DeskState>
  deskAction(action: DeskAction): Promise<DeskState>
  getDraftVersions(id: string): Promise<MailDraft[]>
  reviewDraft(
    id: string,
    revision: number
  ): Promise<{ token: string; draft: MailDraft; from: string }>
  syncMail(): Promise<DeskState>
  cancelWork(): Promise<void>
  onDeskChanged(callback: () => void): () => void
  getAiActivity(): Promise<boolean>
  onAiActivity(callback: (active: boolean) => void): () => void
}
