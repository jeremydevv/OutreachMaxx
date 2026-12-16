import { boards, ashby, lever, type BoardSource } from '../preload/boards'
import { createHash } from 'node:crypto'
import { DomUtils as dom, parseDocument } from 'htmlparser2'
import type {
  ReachCriteria,
  ReachEvent,
  ReachOptions,
  ReachProgress,
  ReachRow
} from '../preload/reach'
import { emailAddress } from './outreach-domain'

type Opening = NonNullable<ReachProgress['openings']>[number] & {
  type?: string
  source: 'Florida' | 'New York' | 'Employer'
  description?: string
  detail?: string
}
const compact = (s: string): string => s.replace(/\s+/g, ' ').trim()
const terms = (s: string): string[] => s.toLowerCase().split(',').map(compact).filter(Boolean)
const fp = (s: string): string => createHash('sha256').update(s.toLowerCase().trim()).digest('hex')
const clean = (s: unknown): string => (typeof s === 'string' ? compact(s).slice(0, 250) : '')
const ny = 'https://statejobs.ny.gov/public/'
const fl = 'https://jobs.myflorida.com'
const internship =
  /\b(?:interns?|internships?|co-?op|student trainee|student assistant|summer analyst|apprentice)\b/i
const named = /^[\p{L}][\p{L}'.-]{0,42}(?: [\p{L}][\p{L}.'-]{0,42}){1,3}$/u
const generic =
  /\b(human|office|division|hr|team|recruit\w*|relations|personnel|department|contact|unit|staff|resource\w*|employment|careers?|resume|vacanc\w*|talent|job|staffing|director|help|hiring|manager|coordinator|inquiries|questions|bureau|administrator|specialist|search committee)\b/i
async function read(url: string, signal: AbortSignal, fetcher: typeof fetch): Promise<string> {
  const r = await fetcher(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(9000)]),
    redirect: 'error',
    headers: {
      Accept: 'application/json, text/html',
      'User-Agent': 'OutreachMaxx/1.0 public job search'
    }
  })
  if (!r.ok || !r.body) throw Error('This source is unavailable.')
  const reader = r.body.getReader()
  const parts: Uint8Array[] = []
  let n = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      n += value.length
      if (n > 8_000_000) throw Error('Too many results from this source.')
      parts.push(value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  return Buffer.concat(parts).toString('utf8')
}
export function parseBoard(
  raw: string,
  org: string,
  source: BoardSource,
  token: string
): Opening[] {
  const data = JSON.parse(raw)
  const jobs = source === 'lever' ? data : data.jobs
  if (!Array.isArray(jobs)) throw Error('Invalid job board.')
  const out: Opening[] = []
  for (const v of jobs.slice(0, 1800)) {
    if (!v || v.isListed === false) continue
    const title = clean(source === 'lever' ? v.text : v.title)
    const url = source === 'lever' ? v.hostedUrl : source === 'ashby' ? v.jobUrl : v.absolute_url
    if (
      !title ||
      typeof url !== 'string' ||
      url.length > 1000 ||
      !/^https:\/\/[a-z0-9.-]+\//i.test(url)
    )
      continue
    const detail =
      source === 'greenhouse' && Number.isSafeInteger(v.id)
        ? 'https://boards-api.greenhouse.io/v1/boards/' + token + '/jobs/' + v.id
        : undefined
    out.push({
      org,
      title,
      url,
      source: 'Employer',
      location:
        source === 'lever'
          ? [
              clean(v.categories?.location),
              clean(v.country),
              v.workplaceType === 'remote' ? 'Remote' : ''
            ]
              .filter(Boolean)
              .join(' · ')
          : clean(v.location?.name ?? v.location),
      type: clean(v.categories?.commitment ?? v.employmentType),
      description:
        [v.descriptionPlain, v.additionalPlain]
          .filter((v) => typeof v === 'string')
          .join(' ')
          .slice(0, 30000) || undefined,
      detail
    })
  }
  return out
}
export function parsePublicJobs(html: string, state: 'Florida' | 'New York'): Opening[] {
  const root = parseDocument(html)
  const rows: Opening[] = []
  for (const row of dom.findAll((n) => n.name === 'tr', root.children)) {
    const cells = dom.findAll((n) => n.name === 'td', row.children)
    const link = dom.findOne(
      (n) =>
        n.name === 'a' &&
        !!n.attribs.href &&
        (state === 'Florida'
          ? /^\/job\/[a-z0-9%./_-]+$/i
          : /^vacancyDetailsView\.cfm\?id=\d+$/i
        ).test(n.attribs.href),
      row.children
    )
    if (!link) continue
    const title = clean(dom.textContent(link))
    const locate = (key: string): string => {
      const elem = dom.findOne(
        (n) => n.attribs.class?.split(' ').includes(key) ?? false,
        row.children
      )
      return elem ? clean(dom.textContent(elem)) : ''
    }
    const place =
      state === 'Florida' ? locate('jobLocation') : cells[6] ? clean(dom.textContent(cells[6])) : ''
    const org =
      state === 'Florida'
        ? locate('jobDepartment') || 'State of Florida'
        : cells[5]
          ? clean(dom.textContent(cells[5]))
          : 'New York State'
    const url = new URL(link.attribs.href, state === 'Florida' ? fl : ny).href
    if (title && !rows.some((v) => v.url === url))
      rows.push({
        title,
        org,
        location: [place, state, 'United States'].filter(Boolean).join(' · '),
        url,
        source: state,
        detail: url
      })
  }
  return rows
}
export function postingContact(job: Opening, html: string): ReachRow | undefined {
  let name = '',
    address = ''
  if (job.source === 'New York') {
    const doc = parseDocument(html)
    const fields: Record<string, string> = {}
    for (const row of dom.findAll((n) => n.attribs.class === 'row', doc.children)) {
      const cols = dom.findAll(
        (n) => ['leftCol', 'rightCol'].includes(n.attribs.class),
        row.children
      )
      if (cols.length === 2)
        fields[clean(dom.textContent(cols[0]))] = clean(dom.textContent(cols[1]))
    }
    name = fields.Name ?? ''
    address = fields['Email Address'] ?? ''
  } else {
    const plain = html ? dom.textContent(parseDocument(html)) : (job.description ?? '')
    const m = compact(plain).match(
      /\b(?:contact|hiring manager|recruiter|questions to|reach out to)\s*:?\s+([A-Z][\p{L}.'-]+(?: [A-Z][\p{L}.'-]+){1,2})(?:,? (?:at|via|email)|\s*[,|:–-])?\s*[(<]?\s*([\w.+-]+@[\w.-]+\.[a-z]{2,})\b/iu
    )
    if (!m) return
    name = m[1].replace(/ at$/i, '')
    address = m[2]
    if (
      /accommodation|disability|fraud|security|do not contact|no solicitation|accessibility/i.test(
        plain.slice(Math.max(0, (m.index || 0) - 128), (m.index || 0) + m[0].length + 100)
      )
    )
      return
  }
  const office =
    job.source === 'New York' &&
    /\b(benefits|personnel|staffing|recruitment|human resources|hiring|talent|hr)\b/i.test(name)
  if ((!office && (!named.test(name) || generic.test(name))) || !address || name.length > 100)
    return
  let email: string
  try {
    email = emailAddress(address)
  } catch {
    return
  }
  const [login, host] = email.split('@')
  if (
    !office &&
    (!name
      .toLowerCase()
      .split(' ')
      .some((part) => part.length >= 3 && login.includes(part)) ||
      /^(jobs|hr|careers|support|accessibility|apply|recruit|info|privacy|accommodation)/i.test(
        login
      ))
  )
    return
  if (/^(?:gmail|yahoo|outlook|icloud|hotmail|protonmail)\./i.test(host)) return
  if (job.source === 'New York' && !/(?:^|\.)ny\.gov$|\.edu$/.test(host)) return
  if (
    job.source === 'Florida' &&
    !/(?:^|\.)(?:myflorida\.com|fl\.gov|florida\.gov|flcourts\.org|flhealth\.gov|flhsmv\.gov|state\.fl\.us)$|\.edu$/.test(
      host
    )
  )
    return
  if (
    job.source === 'Employer' &&
    !host.split('.').includes(job.org.toLowerCase().replace(/[^a-z0-9]/g, ''))
  )
    return
  if (office) {
    if (
      !host.endsWith('.ny.gov') ||
      !/recruit|personnel|hiring|staffing|talent|jobs|careers|resumes|humanresources|hrm?|employment/i.test(
        login
      ) ||
      /privacy|disability|compliance|accessib|accommoda|benefits/i.test(login)
    )
      return
    name = 'Hiring office'
  }
  return {
    name,
    email,
    org: job.org,
    role: office ? 'Hiring office' : 'Hiring contact',
    region: job.location,
    area: job.title,
    score: office ? 78 : 92,
    website: job.url,
    source: 'Public job posting',
    rationale:
      (office ? 'Agency hiring inbox listed for ' : 'Named contact on the published opening for ') +
      job.title +
      '.',
    evidence: {
      roleConfirmed: true,
      emailConfirmed: true,
      checkedAt: new Date().toISOString(),
      eligibility: 'Check the posting requirements.',
      excerpt: 'Hiring contact for ' + job.title + ' at ' + job.org + '.'
    }
  }
}
const families = [
  ['software', 'developer', 'programmer', 'full stack', 'frontend', 'backend'],
  ['machine learning', 'artificial intelligence', 'ai engineer', 'data science'],
  ['health', 'medical', 'clinical', 'nursing'],
  ['design', 'ux', 'ui engineer']
]
function topicMatch(title: string, topic: string): boolean {
  if (title.includes(topic)) return true
  // Treat “software engineering” and “software engineer” as the same search.
  const canonical = (term: string): string =>
    term.replace(/\bengineer(?:ing|s)\b/g, 'engineer').replace(/\bdevelopers\b/g, 'developer')
  title = canonical(title)
  topic = canonical(topic)
  const family = families.find((f) => f.includes(topic))
  return (
    !!family?.some((t) => title.includes(t)) ||
    topic.split(/\s+/).every((word) => title.includes(word))
  )
}
// US entries from the same region catalogue as the location field.
const states: Record<string, string> = {
  arkansas: 'ar',
  'district of columbia': 'dc',
  delaware: 'de',
  florida: 'fl',
  kansas: 'ks',
  louisiana: 'la',
  maryland: 'md',
  missouri: 'mo',
  mississippi: 'ms',
  'north carolina': 'nc',
  oklahoma: 'ok',
  'south carolina': 'sc',
  tennessee: 'tn',
  texas: 'tx',
  'west virginia': 'wv',
  alabama: 'al',
  connecticut: 'ct',
  iowa: 'ia',
  illinois: 'il',
  indiana: 'in',
  maine: 'me',
  michigan: 'mi',
  minnesota: 'mn',
  nebraska: 'ne',
  'new hampshire': 'nh',
  'new jersey': 'nj',
  'new york': 'ny',
  ohio: 'oh',
  'rhode island': 'ri',
  vermont: 'vt',
  wisconsin: 'wi',
  california: 'ca',
  colorado: 'co',
  'new mexico': 'nm',
  nevada: 'nv',
  utah: 'ut',
  arizona: 'az',
  idaho: 'id',
  montana: 'mt',
  'north dakota': 'nd',
  oregon: 'or',
  'south dakota': 'sd',
  washington: 'wa',
  wyoming: 'wy',
  hawaii: 'hi',
  alaska: 'ak',
  kentucky: 'ky',
  massachusetts: 'ma',
  pennsylvania: 'pa',
  virginia: 'va',
  georgia: 'ga'
}
const usCities =
  /\b(?:chicago|seattle|austin|san francisco|los angeles|boston|denver|atlanta|portland|san diego|miami|pittsburgh|boulder|brooklyn|san jose|dallas|houston|menlo park|palo alto|mountain view|philadelphia|raleigh|baltimore|new york city|nyc|sf)\b/i
function locationMatches(place: string, filter: string): boolean {
  const normalized = place
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
  const has = (word: string): boolean => (' ' + normalized + ' ').includes(' ' + word + ' ')
  const usa = ['usa', 'us', 'united states', 'united states of america'].includes(filter)
  if (usa) {
    if (has('united states') || has('us') || has('usa') || has('u s')) return true
    if (
      /\b(?:london|canada|emea|europe|australia|india|latam|uk|ukraine|japan|germany|france|mexico|singapore|toronto|vancouver|ontario|quebec)\b/i.test(
        place
      )
    )
      return false
    return (
      has('remote') ||
      usCities.test(place) ||
      Object.entries(states).some(([label, code]) => has(label) || has(code))
    )
  }
  const state = states[filter] ? filter : Object.keys(states).find((k) => states[k] === filter)
  if (state) return has(state) || has(states[state])
  return place.includes(filter)
}
export async function searchCareers(
  raw: ReachCriteria,
  options: ReachOptions,
  signal: AbortSignal,
  receive: (event: ReachEvent) => void | Promise<void>,
  fetcher: typeof fetch = fetch
): Promise<ReachProgress> {
  const { goal } = raw
  if (
    !['Internship', 'Job'].includes(goal ?? '') ||
    !Number.isInteger(options.limit) ||
    options.limit < 1 ||
    options.limit > 100 ||
    !Array.isArray(options.seen ?? []) ||
    (options.seen?.length ?? 0) > 20000 ||
    !Array.isArray(options.seenOpenings ?? []) ||
    (options.seenOpenings?.length ?? 0) > 10000 ||
    [...(options.seen ?? []), ...(options.seenOpenings ?? [])].some(
      (k) => typeof k !== 'string' || !/^[a-f0-9]{64}$/.test(k)
    )
  )
    throw Error('Check the career search.')
  const inputs = [
    raw.topics,
    raw.keywords,
    raw.locations,
    raw.roles,
    raw.institution,
    raw.sources,
    options.exclude ?? ''
  ]
  if (inputs.some((s) => typeof s !== 'string' || s.length > 600 || /[@\r\n]|:\/\//.test(s)))
    throw Error('Use public terms only.')
  const orgs = terms(raw.institution),
    topics = terms(raw.topics),
    keywords = terms(raw.keywords),
    places = terms(raw.locations),
    exclude = terms(options.exclude ?? '')
  if (orgs.length > 3) throw Error('Choose up to three companies.')
  const progress: ReachProgress = {
    stage: 'Checking job boards',
    found: 0,
    checked: 0,
    skipped: 0,
    cacheHits: 0,
    pageReads: 0,
    apiRequests: 0,
    more: false,
    persistent: true
  }
  const failures = new Set<string>()
  const tasks: { org: string; load: () => Promise<Opening[]> }[] = []
  const check = (org: string): boolean =>
    !orgs.length || orgs.some((q) => org.toLowerCase().includes(q))
  const selectedSources = terms(raw.sources)
  const allSources =
    !selectedSources.length ||
    selectedSources.some((s) => ['all job boards', 'career pages'].includes(s))
  const publicBoards = allSources || selectedSources.includes('state agencies')
  const allows = (type: BoardSource): boolean =>
    allSources || selectedSources.includes('company websites') || selectedSources.includes(type)
  function board(org: string, slug: string, type: BoardSource): void {
    if (!allows(type)) return
    if (!/^[a-z0-9_-]{1,63}$/i.test(slug)) return
    const url =
      type === 'greenhouse'
        ? 'https://boards-api.greenhouse.io/v1/boards/' + slug + '/jobs'
        : type === 'lever'
          ? 'https://api.lever.co/v0/postings/' + slug + '?mode=json&limit=250'
          : 'https://api.ashbyhq.com/posting-api/job-board/' + slug
    tasks.push({
      org,
      load: async () => parseBoard(await read(url, signal, fetcher), org, type, slug)
    })
  }
  for (const [org, slug] of Object.entries(boards)) if (check(org)) board(org, slug, 'greenhouse')
  for (const [org, slug] of Object.entries(ashby))
    if (
      check(org) &&
      (orgs.length ||
        options.deeper ||
        selectedSources.includes('ashby') ||
        ['Ramp', 'Notion'].includes(org))
    )
      board(org, slug, 'ashby')
  for (const [org, slug] of Object.entries(lever)) if (check(org)) board(org, slug, 'lever')
  for (const org of orgs) {
    if (
      tasks.some((t) => t.org.toLowerCase().includes(org)) ||
      /state of|florida|new york/.test(org)
    )
      continue
    const token = org.replace(/[^\w-]/g, '')
    board(org, token, 'greenhouse')
    board(org, token, 'ashby')
    board(org, token, 'lever')
  }
  const statesAllowed =
    !orgs.length ||
    orgs.some((org) => /florida|new york|state|health|department|agency|services/.test(org))
  for (const state of ['Florida', 'New York'] as const)
    if (
      publicBoards &&
      statesAllowed &&
      (!places.length ||
        places.some((f) => locationMatches(state.toLowerCase() + ' united states', f)))
    ) {
      const url =
        state === 'Florida'
          ? fl +
            '/search/?q=' +
            encodeURIComponent(
              goal === 'Internship' ? 'intern' : (keywords[0] || topics[0] || '').slice(0, 64)
            )
          : ny + 'vacancyTable.cfm'
      tasks.unshift({
        org: state,
        load: async () => parsePublicJobs(await read(url, signal, fetcher), state)
      })
    }
  const collected: Opening[] = []
  async function pool<T>(work: T[], max: number, process: (t: T) => Promise<void>): Promise<void> {
    const queue = [...work]
    await Promise.all(
      Array.from({ length: Math.min(max, queue.length) }, async () => {
        while (queue.length) {
          signal.throwIfAborted()
          await process(queue.shift()!)
        }
      })
    )
  }
  await pool(tasks, 4, async (t) => {
    progress.apiRequests++
    try {
      collected.push(...(await t.load()))
    } catch {
      failures.add(t.org)
    }
    signal.throwIfAborted()
    await receive({ type: 'progress', progress: { ...progress } })
  })
  const knownOpenings = new Set(options.refresh ? [] : options.seenOpenings || [])
  const candidates = collected
    .filter((v) => {
      const title = v.title.toLowerCase(),
        location = v.location.toLowerCase()
      const isIntern = internship.test(title + ' ' + (v.type ?? ''))
      const all = title + ' ' + location + ' ' + v.org.toLowerCase()
      return (
        !knownOpenings.has(fp(v.url)) &&
        (goal === 'Internship') === isIntern &&
        check(v.org) &&
        (!places.length || places.some((f) => locationMatches(location, f))) &&
        (!topics.length || topics.some((t) => topicMatch(title, t))) &&
        (!keywords.length ||
          (raw.all
            ? keywords.every((t) => topicMatch(all, t))
            : keywords.some((t) => topicMatch(all, t)))) &&
        !exclude.some((t) => all.includes(t))
      )
    })
    .sort(
      (a, b) =>
        Number(b.source !== 'Employer') - Number(a.source !== 'Employer') ||
        a.title.localeCompare(b.title) ||
        a.org.localeCompare(b.org)
    )
  const matches = [...new Map(candidates.map((j) => [j.url, j])).values()]
  const limit = options.deeper ? 32 : 12
  const page = matches.slice(0, limit)
  const displayed = page.map(({ title, url, org, location }) => ({ title, url, org, location }))
  progress.openings = []
  progress.stage = 'Checking published hiring contacts'
  const seen = new Set(options.seen),
    counts = new Map<string, number>()
  const roles = terms(raw.roles)
  const allowed =
    !roles.length ||
    roles.some((r) =>
      /recruit|hiring|early career|coordinator|talent|hr |contact|personnel/i.test(r)
    )
  // Don't advance the opening cursor past a contact we didn't have room
  // to return. Keep at most one in-flight check per remaining contact.
  if (!allowed) progress.openings = displayed
  let processed = 0
  while (allowed && processed < page.length && progress.found < options.limit) {
    const jobs = page.slice(processed, processed + Math.min(3, options.limit - progress.found))
    await pool(jobs, 3, async (job) => {
      try {
        let html = ''
        if (job.detail) {
          progress.pageReads++
          html = await read(job.detail, signal, fetcher)
          if (job.source === 'Employer') {
            const raw = JSON.parse(html).content
            html = typeof raw === 'string' ? dom.textContent(parseDocument(raw)) : ''
          }
        }
        signal.throwIfAborted()
        progress.checked++
        const row = postingContact(job, html)
        if (!row || row.score < (options.minScore ?? 0) || progress.found >= options.limit) return
        if (seen.has(fp(row.email))) {
          progress.skipped++
          return
        }
        const n = counts.get(row.org) ?? 0
        if (options.perOrg && n >= options.perOrg) return
        seen.add(fp(row.email))
        counts.set(row.org, n + 1)
        progress.found++
        await receive({ type: 'contacts', rows: [row], progress: { ...progress } })
      } catch {
        signal.throwIfAborted()
        failures.add(job.org)
      }
    })
    processed += jobs.length
    progress.openings = displayed.slice(0, processed)
    await receive({ type: 'progress', progress: { ...progress } })
  }
  signal.throwIfAborted()
  const more =
    matches.length > progress.openings.length ||
    (!options.deeper && allows('ashby') && !orgs.length && !selectedSources.includes('ashby'))
  const unavailable = [...failures].filter((o) => !collected.some((v) => v.org === o))
  return {
    ...progress,
    unavailable: unavailable.length ? [unavailable.length + ' unavailable sources'] : [],
    stage:
      progress.found >= options.limit
        ? 'target'
        : !collected.length && failures.size
          ? 'partial'
          : 'complete',
    deeper: more,
    more,
    exhausted: !more
  }
}
