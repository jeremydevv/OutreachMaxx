import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { emailAddress, publicSource } from './outreach-domain'
import type {
  ReachCriteria,
  ReachOptions,
  ReachEvent,
  ReachProgress,
  ReachRow
} from '../preload/reach'

export function helperDirectory(root: string): string {
  const os =
    process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : process.platform
  return join(root, '.runtime', 'reach', os + '-' + process.arch)
}

function field(value: unknown, required = false): string {
  if (
    typeof value !== 'string' ||
    value.length > 600 ||
    /[@\n\r]|:\/\/|www\./i.test(value) ||
    value.split(',').filter((v) => v.trim()).length > 24 ||
    (required && !/[\p{L}\p{N}]/u.test(value))
  )
    throw Error('Check the search fields. Use public terms without addresses or links.')
  return value.trim()
}

export function prepareQuery(
  raw: ReachCriteria,
  options: ReachOptions
): ReachCriteria & ReachOptions {
  if (
    !raw ||
    !options ||
    typeof raw.all !== 'boolean' ||
    !Number.isInteger(options.limit) ||
    options.limit < 1 ||
    options.limit > 100
  )
    throw Error('Choose 1–100 contacts.')
  const seen = options.seen ?? []
  if (
    !Array.isArray(seen) ||
    seen.length > 20000 ||
    seen.some((h) => typeof h !== 'string' || !/^[0-9a-f]{64}$/.test(h))
  )
    throw Error('Check the previous contact list.')
  const institution = field(raw.institution)
  if (institution.split(',').filter((s) => s.trim()).length > 3)
    throw Error('Choose up to three institutions.')
  for (const value of [options.perOrg ?? 0, options.minScore ?? 0])
    if (!Number.isInteger(value) || value < 0 || value > 100)
      throw Error('Check the search limits.')
  const sources = field(raw.sources, true)
  if (
    sources
      .split(',')
      .some((v) => !['Faculty directories', 'Lab websites', 'Publications'].includes(v.trim()))
  )
    throw Error('Choose faculty directories, lab websites or publications.')
  const targets = field(raw.targets ?? '')
  // Deliberate whitelist. Never forward a workspace, provider credential or arbitrary renderer properties.
  return {
    topics: field(raw.topics, !targets),
    keywords: field(raw.keywords),
    institution,
    locations: field(raw.locations),
    roles: field(raw.roles, true),
    sources,
    all: raw.all,
    targets,
    remote: raw.remote === true,
    limit: options.limit,
    seen,
    refresh: options.refresh === true,
    deeper: options.deeper === true,
    exclude: field(options.exclude ?? ''),
    perOrg: options.perOrg ?? 0,
    minScore: options.minScore ?? 0
  }
}
function articleUrl(s: unknown): boolean {
  return (
    typeof s === 'string' &&
    /^https:\/\/(?:openalex\.org\/W\d{1,30}|doi\.org\/10\.\d{4,9}\/[A-Za-z0-9._();:/-]{1,220})$/.test(
      s
    )
  )
}
function validRow(row: ReachRow): boolean {
  return (
    !!row &&
    !!row.name &&
    !!row.org &&
    [
      row.name,
      row.org,
      row.area,
      row.role,
      row.region,
      row.source,
      row.rationale,
      row.evidence?.excerpt,
      row.evidence?.eligibility
    ].every((t) => typeof t === 'string' && t.length <= 1200) &&
    Number.isInteger(row.score) &&
    row.score >= 0 &&
    row.score <= 100 &&
    (row.evidence.paperUrl === undefined || articleUrl(row.evidence.paperUrl)) &&
    (row.evidence.paperTitle === undefined ||
      (typeof row.evidence.paperTitle === 'string' && row.evidence.paperTitle.length <= 520)) &&
    typeof row.evidence.emailConfirmed === 'boolean' &&
    typeof row.evidence.roleConfirmed === 'boolean' &&
    Number.isFinite(Date.parse(row.evidence.checkedAt)) &&
    emailAddress(row.email) === row.email &&
    !!publicSource(row.website)
  )
}
export interface ReachRuntime {
  directory: string
  cache?: { path: string; key: string }
}
export type Receive = (event: ReachEvent) => Promise<void> | void

// A manual entry must meet the same ownership test as a discovered profile.
// The evidence process only receives public page contents through its pipe.
export async function verifyFacultyProfile(
  directory: string,
  html: string,
  source: string,
  name: string,
  org: string,
  email: string
): Promise<boolean> {
  const host = new URL(publicSource(source)).hostname
  if (Buffer.byteLength(html) > 2_000_000) return false
  const binary = join(
    directory,
    process.platform === 'win32' ? 'reach-evidence.exe' : 'reach-evidence'
  )
  return new Promise<boolean>((resolve) => {
    const child = execFile(
      binary,
      [],
      {
        timeout: 4000,
        maxBuffer: 1_000_000,
        windowsHide: true,
        encoding: 'utf8',
        env: process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}
      },
      (error, output) => {
        if (error) {
          resolve(false)
          return
        }
        try {
          const result = JSON.parse(output)
          const row = result.rows?.[0]
          resolve(
            result.recognized === true &&
              result.rows.length === 1 &&
              row.email === email &&
              row.emailConfirmed === true &&
              row.roleConfirmed === true
          )
        } catch {
          resolve(false)
        }
      }
    )
    child.stdin?.on('error', () => resolve(false))
    child.stdin?.end(
      JSON.stringify({ html, host, name, org, kind: 'profile', roles: ['Professor'] }) + '\n'
    )
  })
}

// Each request owns one process tree. A terminal event follows every partial
// result, and the promise resolves only after the helpers have closed.
export async function runReach(
  runtime: ReachRuntime,
  criteria: ReachCriteria,
  options: ReachOptions,
  signal: AbortSignal,
  receive: Receive
): Promise<ReachProgress> {
  const query = prepareQuery(criteria, options)
  signal.throwIfAborted()
  const binary = join(runtime.directory, process.platform === 'win32' ? 'reach.exe' : 'reach')
  const child = spawn(binary, runtime.cache ? [runtime.cache.path] : [], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
    env: process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}
  })
  let spawnFailed = false
  child.on('error', () => {
    spawnFailed = true
  })
  child.stdin.on('error', () => {
    /* Process close handles a stopped reader. */
  })
  const closed = once(child, 'close').catch(() => [1])
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  let killTimer: NodeJS.Timeout | undefined
  const stop = (): void => {
    child.stdin.end()
    killTimer ??= setTimeout(() => {
      child.kill('SIGKILL')
    }, 1500)
  }
  const watchdog = setTimeout(stop, 65000)
  signal.addEventListener('abort', stop, { once: true })
  let final: ReachProgress | undefined
  let count = 0
  let total = 0
  try {
    child.stdin.write(JSON.stringify({ version: 1, query, key: runtime.cache?.key }) + '\n')
    for await (const line of lines) {
      if (signal.aborted) continue
      total += line.length
      if (final || line.length > 1_000_000 || total > 3_000_000)
        throw Error('Unexpected search response.')
      const ev: ReachEvent = JSON.parse(line)
      if (
        !['progress', 'contacts', 'done'].includes(ev.type) ||
        !ev.progress ||
        typeof ev.progress.stage !== 'string'
      )
        throw Error('Invalid search update.')
      if (ev.type === 'contacts') {
        if (
          !Array.isArray(ev.rows) ||
          !ev.rows.length ||
          ev.rows.length + count > query.limit ||
          !ev.rows.every(validRow)
        )
          throw Error('Invalid contact evidence.')
        count += ev.rows.length
      } else if (ev.rows !== undefined) throw Error('Invalid search update.')
      const papers = ev.progress.papers
      if (
        papers !== undefined &&
        (ev.type !== 'done' ||
          !Array.isArray(papers) ||
          papers.length > 5 ||
          !papers.every(
            (p) =>
              articleUrl(p.url) &&
              [p.title, p.author, p.org].every(
                (s) => typeof s === 'string' && s.length > 0 && s.length <= 600
              )
          ))
      )
        throw Error('Invalid publication evidence.')
      if (ev.progress.found !== count) throw Error('Unexpected search count.')
      if (ev.type === 'done') final = ev.progress
      await receive(ev)
    }
    const [code] = await closed
    if (signal.aborted) throw Error('Search stopped. Received people remain saved.')
    if (spawnFailed)
      throw Error('The local search helper could not start. Rebuild the app or reinstall it.')
    if (!final || code !== 0)
      throw Error('Local search ended early. Received contacts are still available.')
    return final
  } finally {
    signal.removeEventListener('abort', stop)
    clearTimeout(watchdog)
    lines.close()
    if (child.exitCode === null && child.signalCode === null) stop()
    await closed
    clearTimeout(killTimer)
  }
}
