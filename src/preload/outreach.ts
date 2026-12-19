export interface Profile {
  name: string
  education: string
  school: string
  location: string
  availability: string
  interests: string[]
}
export interface Candidate {
  id: string
  name: string
  institution: string
  email: string
  sourceUrl: string
  summary: string
  sourceExcerpt?: string
  eligibility: string
  verified: boolean
  checkedAt?: string
}
export interface Draft {
  id: string
  candidateId: string
  to: string
  subject: string
  body: string
  revision: number
  status: 'draft' | 'sending' | 'sent' | 'failed' | 'unknown'
  createdAt: string
  updatedAt: string
  from?: string
  providerMessageId?: string
  error?: string
}
export interface Workspace {
  version: 1
  profile: Profile
  setupComplete: boolean
  candidates: Candidate[]
  drafts: Draft[]
  stepTimes: Record<string, number>
}
export interface EmailStatus {
  custom?: Record<'gmail' | 'outlook', boolean>
  managed?: Record<'gmail' | 'outlook', boolean>
  error?: string
  connected: boolean
  email: string | null
  provider: 'gmail' | 'outlook' | null
  available: { gmail: boolean; outlook: boolean }
}
export interface OutreachApi {
  getWorkspace(): Promise<Workspace>
  saveProfile(profile: Profile, complete: boolean): Promise<Workspace>
  saveSetup(profile: Profile): Promise<Workspace>
  getEmailStatus(): Promise<EmailStatus>
  configureEmail(
    provider: 'gmail' | 'outlook',
    registration: { clientId: string; clientSecret?: string } | null
  ): Promise<void>
  connectEmail(provider: 'gmail' | 'outlook'): Promise<EmailStatus>
  cancelEmailConnection(): Promise<void>
  disconnectEmail(): Promise<void>
  discoverProfessors(): Promise<Workspace>
  addProfessor(input: {
    name: string
    institution: string
    email: string
    sourceUrl: string
  }): Promise<Workspace>
  saveDraft(input: {
    candidateId: string
    subject: string
    body: string
    revision?: number
  }): Promise<Workspace>
  sendDraft(id: string, revision: number, from: string): Promise<Workspace>
  openSource(url: string): Promise<void>
}
