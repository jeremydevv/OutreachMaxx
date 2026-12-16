export interface ReachCriteria {
  goal?: 'Research' | 'Internship' | 'Job'
  topics: string
  keywords: string
  institution: string
  locations: string
  roles: string
  sources: string
  all: boolean
  targets?: string
  remote?: boolean
}

export interface ReachOptions {
  limit: number
  seen?: string[]
  seenOpenings?: string[]
  refresh?: boolean
  deeper?: boolean
  exclude?: string
  minScore?: number
  perOrg?: number
}

export interface Evidence {
  emailConfirmed: boolean
  roleConfirmed: boolean
  eligibility: string
  excerpt: string
  paperTitle?: string
  paperUrl?: string
  checkedAt: string
}

export interface ReachRow {
  fingerprint?: string
  name: string
  email: string
  org: string
  area: string
  role: string
  region: string
  source: string
  website: string
  score: number
  rationale: string
  evidence: Evidence
}

export interface ReachPaper {
  title: string
  url: string
  author: string
  org: string
}
export interface ReachProgress {
  department?: string
  deeper?: boolean
  exhausted?: boolean
  papers?: ReachPaper[]
  openings?: { title: string; org: string; location: string; url: string }[]
  stage: string
  found: number
  skipped: number
  checked: number
  apiRequests: number
  pageReads: number
  cacheHits: number
  unavailable?: string[]
  more: boolean
  persistent: boolean
}
export interface ReachEvent {
  type: 'progress' | 'contacts' | 'done'
  rows?: ReachRow[]
  progress: ReachProgress
}
