import type { Account, MailMessage, Opportunity, Prospect, Project } from './desk'
import type { ReachCriteria, ReachOptions, ReachEvent, ReachProgress, ReachRow } from './reach'

export type ModelTransfer = {
  id: string
  phase: 'downloading' | 'checking' | 'loading'
  bytes: number
  total: number
}
export type DeviceModel = {
  id: string
  name: string
  ram: number
  bytes: number
  compact: boolean
  installed: boolean
  damagedBytes?: number
  partial: number
}
export type DeviceModels = {
  supported: boolean
  chip: string
  ram: number
  free: number
  recommended?: string
  models: DeviceModel[]
  transfer?: ModelTransfer
  loaded?: string
}
export type KeyProvider = 'openai' | 'anthropic' | 'openrouter'
export type LiveProvider = KeyProvider | 'apple' | 'chatgpt' | 'local'
export type AppleStatus = 'available' | 'unsupported' | 'disabled' | 'preparing' | 'unavailable'
// Prices are USD per million text tokens, matching provider.max_price.
export type RouterPrice = { input: number; output: number }
export type RouterRoute = {
  model: string
  endpoint: string
  label: string
  host: string
  intermittent?: boolean
  pricing?: RouterPrice
}
export type DraftProvider = { provider: LiveProvider; model: string; route?: RouterRoute }
export type ProviderInfo = {
  chatgpt: boolean
  openai: boolean
  anthropic: boolean
  apple: AppleStatus
  device: DeviceModels
  openrouter: boolean
  routerRoute?: RouterRoute
  selected?: DraftProvider
}
export type ProviderChange =
  | { action: 'manual' }
  | { action: 'link-router'; provider: 'openrouter'; browser?: boolean; key?: string }
  | { action: 'connect'; provider: 'local'; model: string; download: boolean }
  | { action: 'delete-model'; model: string }
  | { action: 'remove'; provider: KeyProvider }
  | { action: 'connect'; provider: 'apple' | 'chatgpt' }
  | { action: 'connect'; provider: 'openai' | 'anthropic'; key?: string; model?: string }
  | {
      action: 'connect'
      provider: 'openrouter'
      key?: string
      model: string
      endpoint: string
      approvedPrice?: RouterPrice
      host?: string
      browser?: boolean
    }

export type SpaceMail = {
  accounts: Account[]
  defaultId: string
  projects: Project[]
  contacts: Prospect[]
  threads: Opportunity[]
  messages: MailMessage[]
  deliveries: {
    id: string
    status: string
    candidateId: string
    accountId: string
    projectId: string
  }[]
  profile: {
    name: string
    school: string
    education: string
    interests: string[]
    signature: string
  }
}
export type SpaceFile = { id: string; name: string; type: string; size: number; modified: number }
export interface StoredSpace {
  revision: number
  json: string
  files: string[]
}
export type DirectoryAccess = 'search' | 'publish'
export type SpaceSnapshot = {
  saved?: StoredSpace
  mail: SpaceMail
  ai: ProviderInfo
  sharedDirectory?: DirectoryAccess
}
export type SpaceIdentity = Pick<ReachRow, 'name' | 'org' | 'email' | 'role' | 'website'>
export type Envelope = {
  id: string
  spaceId: string
  spaceName: string
  goal: string
  person: SpaceIdentity
  subject: string
  body: string
  sender: string
  attachment?: SpaceFile
  replyTo?: string
  threadId?: string
}
export interface DraftRequest {
  selection?: DraftProvider
  alternative?: boolean
  goal: string
  topics: string
  person: Pick<ReachRow, 'name' | 'org' | 'role' | 'area'> & { excerpt?: string }
  fields: Partial<
    Record<'school' | 'program' | 'courses' | 'projects' | 'awards' | 'skills', string>
  >
  previous: string[]
}
export type SourceDetails = {
  photo?: string
  linkedIn?: string
  history?: string
  url: string
  checkedAt: number
}
export type CatalogAccess = {
  revision: string
  enabled: boolean
  canSign: boolean
  device?: string
}
export type DirectoryAction =
  | { action: 'policy'; page: 'privacy' | 'terms' }
  | { action: 'access' | 'disable' }
  | { action: 'enable'; revision: string; accepted: true; device: boolean }
  | { action: 'publish'; people: SpaceIdentity[] }
  | { action: 'withdraw'; ids: string[] }
  | { action: 'mine' }
  | { action: 'search'; query: string; limit: number }
export type DirectoryItem = SpaceIdentity & {
  id: string
  area: string
  checkedAt: string
  review: 'pending' | 'published' | 'paused'
}
export type DirectoryResult = { items: DirectoryItem[]; rejected?: number; access?: CatalogAccess }
export interface SpacesApi {
  onSettings: (open: () => void) => () => void
  afterSave(ready: boolean): Promise<void>
  load(): Promise<SpaceSnapshot>
  save(state: StoredSpace): Promise<number>
  storeFile(bytes: Uint8Array): Promise<string>
  readFile(id: string): Promise<Uint8Array>
  mail(): Promise<SpaceMail>
  provider(change: ProviderChange): Promise<ProviderInfo>
  providers(): Promise<ProviderInfo>
  routerRoutes(): Promise<RouterRoute[]>
  cancelRouter(): Promise<void>
  pauseModel(): Promise<void>
  unloadModel(): Promise<void>
  onModelState(receive: (progress: ModelTransfer | undefined, loaded?: string) => void): () => void
  generate(
    request: DraftRequest
  ): Promise<{ subject: string; body: string } | { needsReview: string }>
  prepare(entries: Envelope[]): Promise<string[]>
  deliver(token: string): Promise<'sent' | 'unknown' | 'failed'>
  details(who: SpaceIdentity): Promise<SourceDetails>
  directory(input: DirectoryAction): Promise<DirectoryResult>
  verify(person: SpaceIdentity): Promise<ReachRow>
  stream(
    id: string,
    criteria: ReachCriteria,
    options: ReachOptions,
    receive: (e: ReachEvent) => void
  ): Promise<ReachProgress>
  openProfile(url: string, person: SpaceIdentity): Promise<void>
  openJob(url: string): Promise<void>
  cancelDrafting(): Promise<void>
  cancel(): Promise<void>
}
