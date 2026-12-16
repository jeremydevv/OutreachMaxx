import type { ReachCriteria, ReachProgress } from '../../../preload/reach'
import { onlyNewContacts, addressKey } from './contactIdentity'
import {
  classify,
  contactMatches,
  type Contact,
  type Batch,
  type Space,
  type Filters,
  type Mode
} from './model'
import { terms } from './tokens'

type SourceRow = Pick<
  Contact,
  | 'name'
  | 'email'
  | 'role'
  | 'org'
  | 'region'
  | 'area'
  | 'score'
  | 'source'
  | 'website'
  | 'rationale'
  | 'evidence'
>
export function researchQuery(space: Space, filters: Filters): ReachCriteria {
  // Explicit batch tags replace their saved defaults. Otherwise a saved topic
  // and city can silently veto every result at a newly selected university.
  const research = space.goal === 'Research'
  const topics = research && filters.keywords.trim() ? filters.keywords : space.topics
  return {
    topics,
    keywords: research && !filters.allTerms ? '' : filters.keywords,
    institution: filters.organization,
    roles: filters.roles || space.role,
    locations: filters.region || (research && filters.organization.trim() ? '' : space.location),
    all: !!filters.allTerms,
    sources: filters.sources || space.source
  }
}

// A broader search is a new, explicitly chosen batch. Use the exact criteria
// saved on the original even if the Space's defaults have since changed.
export function broaderResearch(batch: Batch):
  | {
      label: string
      detail: string
      filters: Filters
      criteria: ReachCriteria
    }
  | undefined {
  const query = batch.criteria
  if (
    !query ||
    query.goal !== 'Research' ||
    query.targets ||
    batch.stopped ||
    batch.error ||
    batch.seen
  )
    return
  const filters = { ...batch.filters, allTerms: false }
  if (query.all && terms(query.keywords).length > 1) {
    return {
      label: 'Match any topic',
      detail: 'Start a separate batch with any of these topics. Your other filters stay the same.',
      filters,
      criteria: { ...query, all: false, keywords: '' }
    }
  }
  const department = batch.progress?.department?.trim()
  if (
    !department ||
    !query.institution ||
    terms(query.institution).length !== 1 ||
    terms(query.topics).some((t) => t.toLowerCase() === department.toLowerCase())
  )
    return
  return {
    label: 'Search ' + department,
    detail:
      'Try a broader topic at ' + query.institution + '. Your original search will stay saved.',
    filters: { ...filters, keywords: department },
    criteria: { ...query, topics: department, keywords: '', all: false }
  }
}

export function continueResearch(
  previous: ReachProgress | undefined,
  current: ReachProgress
): ReachProgress {
  if (!previous) return current
  function merge<T extends { url: string }>(before?: T[], next?: T[]): T[] | undefined {
    if (!before?.length) return next
    return [...new Map([...before, ...(next ?? [])].map((item) => [item.url, item])).values()]
  }
  return {
    ...current,
    openings: merge(previous.openings, current.openings),
    papers: merge(previous.papers, current.papers),
    checked: previous.checked + current.checked,
    found: previous.found + current.found
  }
}

// This local index prevents repeated lookups from consuming another batch.
// Names, messages and the account list never enter the request.
export async function knownAddresses(people: Contact[]): Promise<string[]> {
  const addresses = [
    ...new Set(
      people
        .flatMap((p) => [p.email, p.otherEmail, p.id.includes('@') ? p.id : undefined])
        .filter((v): v is string => !!v)
        .map((email) => addressKey({ email }))
    )
  ]
  return knownKeys(addresses)
}
export async function knownKeys(addresses: string[]): Promise<string[]> {
  const keys: string[] = []
  const encode = new TextEncoder()
  for (let i = 0; i < addresses.length; i += 128) {
    keys.push(
      ...(await Promise.all(
        addresses.slice(i, i + 128).map(async (v) => {
          const digest = await crypto.subtle.digest('SHA-256', encode.encode(v))
          return Array.from(new Uint8Array(digest), (byte) =>
            byte.toString(16).padStart(2, '0')
          ).join('')
        })
      ))
    )
  }
  return keys
}

export function matchResearch(
  rows: SourceRow[],
  space: Space,
  spaces: Space[],
  filters: Filters,
  mode: Mode
): { matches: Contact[]; seen: number } {
  const others = spaces.filter((s) => s.id !== space.id)
  const previous = new Map(
    others.flatMap((s) =>
      s.people
        .filter((p) => p.messages.length)
        .flatMap((p) =>
          [addressKey(p), p.otherEmail?.trim().toLowerCase(), p.id.toLowerCase()].map(
            (a) => [a, s.name] as const
          )
        )
    )
  )
  const blocked = terms(filters.exclude || '')
  const found: Contact[] = rows
    .map((source): Contact => {
      const id = addressKey(source)
      const prior = previous.get(id)
      return {
        ...source,
        sourceIdentity: {
          name: source.name,
          role: source.role,
          email: source.email,
          org: source.org,
          website: source.website || ''
        },
        id,
        batchId: '',
        previous: prior,
        decision:
          source.role !== 'Hiring office' &&
          source.evidence?.emailConfirmed &&
          source.evidence.roleConfirmed
            ? classify(mode, source.score, prior)
            : 'Needs review',
        notes: '',
        tags: [],
        messages: [],
        unread: false
      }
    })
    .filter((p) => p.score >= filters.minScore && !blocked.some((t) => contactMatches(p, t)))
    .sort((a, b) => b.score - a.score)
  const known = filters.newOnly ? spaces.flatMap((s) => s.people) : space.people
  const unique = onlyNewContacts(known, found)
  const counts = new Map<string, number>()
  const matches = unique.filter((p) => {
    const count = (counts.get(p.org) ?? 0) + 1
    counts.set(p.org, count)
    return !filters.perOrg || count <= filters.perOrg
  })
  return { matches, seen: found.length - unique.length }
}
