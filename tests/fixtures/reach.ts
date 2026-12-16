// Provider fixture for isolated renderer/service journeys. No HTTP or model.
import type { ReachCriteria, ReachOptions, ReachRow } from '../../src/preload/reach'
import type { ReachRuntime, Receive } from '../../src/main/reach'
import { createHash } from 'node:crypto'
export async function verifyFacultyProfile(): Promise<boolean> {
  return true
}
export const helperDirectory = (): string => 'isolated'
interface Fixture {
  facultyPages?: {
    name: string
    institution: string
    url: string
    emails: string[]
    role?: string
    researchExcerpt?: string
    paperTitle?: string
    paperUrl?: string
    needsReview?: boolean
  }[]
  facultyGate?: Promise<void>
  facultyPublished?: () => void
  calls?: { criteria: ReachCriteria; options: ReachOptions }[]
}
export function runner(f: Fixture) {
  return async function runReach(
    _runtime: ReachRuntime,
    criteria: ReachCriteria,
    options: ReachOptions,
    signal: AbortSignal,
    receive: Receive
  ) {
    ;(f.calls ??= []).push({ criteria, options })
    const progress = {
      stage: 'Checking university pages',
      found: 0,
      skipped: 0,
      checked: 0,
      apiRequests: 0,
      pageReads: 0,
      cacheHits: 0,
      more: false,
      persistent: true
    }
    await receive({ type: 'progress', progress: { ...progress } })
    for (const item of f.facultyPages ?? []) {
      signal.throwIfAborted()
      if (progress.found >= options.limit) break
      const email = item.emails[0]
      if (options.seen?.includes(createHash('sha256').update(email).digest('hex'))) {
        progress.skipped++
        continue
      }
      const row: ReachRow = {
        name: item.name,
        email,
        org: item.institution,
        role: item.role ?? 'Professor',
        area: 'Water quality',
        region: 'Florida',
        source: 'Academic directory',
        website: item.url,
        score: 95,
        rationale: 'Research in water quality.',
        evidence: {
          paperTitle: criteria.sources.includes('Publications') ? item.paperTitle : undefined,
          paperUrl: criteria.sources.includes('Publications') ? item.paperUrl : undefined,
          emailConfirmed: !item.needsReview,
          roleConfirmed: true,
          eligibility: 'Not confirmed',
          excerpt: item.researchExcerpt ?? '',
          checkedAt: new Date().toISOString()
        }
      }
      progress.found++
      progress.checked++
      await receive({ type: 'contacts', rows: [row], progress: { ...progress } })
      f.facultyPublished?.()
      if (f.facultyGate) await f.facultyGate
    }
    signal.throwIfAborted()
    progress.stage = 'complete'
    await receive({ type: 'done', progress: { ...progress } })
    return progress
  }
}
export const runReach = runner({
  facultyPages: [
    {
      name: 'Directory Researcher',
      institution: 'Example University',
      url: 'https://example.edu/people/researcher',
      emails: ['researcher@example.edu'],
      role: 'Professor',
      researchExcerpt: 'Research in water quality.',
      paperTitle: 'Water quality model',
      paperUrl: 'https://openalex.org/W1234567'
    }
  ]
})
