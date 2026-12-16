import { createHash } from 'node:crypto'

export interface DiscoveryFilters {
  query: string
  location: string
  institution: string
  remote: boolean
  targets?: string
  role?: string
}
export interface DirectoryPerson {
  name: string
  institution: string
  identifier?: string
  orcid?: string
  works: { title: string; url: string; year?: number }[]
  source: 'OpenAlex' | 'Crossref'
}
export interface DirectoryResult {
  people: DirectoryPerson[]
  institutions: { name: string; url: string; ror: string; location: string }[]
  providers: { name: string; status: string; count: number }[]
  at: string
  facultyPages?: {
    name: string
    institution: string
    url: string
    text: string
    emails: string[]
    role?: string
    researchExcerpt?: string
    source?: string
  }[]
}
export function discoveryKey(filters: DiscoveryFilters): string {
  return createHash('sha256')
    .update(
      'faculty-directory-v3:' +
        JSON.stringify(
          Object.entries(filters)
            .sort()
            .map(([k, v]) => [k, typeof v === 'string' ? v.toLowerCase().trim() : v])
        )
    )
    .digest('hex')
}
export async function directoryJson(url: URL): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: {
      'User-Agent': 'OutreachMaxx/0.2 (academic research discovery)',
      Accept: 'application/json'
    }
  })
  if (!response.ok)
    throw new Error(
      response.status === 429
        ? 'Rate limited; retry later.'
        : `Directory unavailable (${response.status}).`
    )
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Empty directory response.')
  let size = 0
  const chunks: Uint8Array[] = []
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > 4 * 1024 * 1024) throw new Error('Directory page exceeded the size limit.')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
const string = (value: unknown): string => (typeof value === 'string' ? value : '')
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
const array = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.map(object) : []
const list = (value: unknown): string[] =>
  Array.isArray(value) ? value.map(string).filter(Boolean) : []
export async function searchDirectories(filters: DiscoveryFilters): Promise<DirectoryResult> {
  const result: DirectoryResult = {
    people: [],
    institutions: [],
    providers: [],
    at: new Date().toISOString()
  }
  const query = [filters.query, filters.institution, filters.targets].filter(Boolean).join(' ')
  const jobs: [string, () => Promise<number>][] = [
    [
      'OpenAlex',
      async () => {
        const named = !!filters.targets?.trim()
        const url = new URL(
          named ? 'https://api.openalex.org/authors' : 'https://api.openalex.org/works'
        )
        url.searchParams.set('search', named ? filters.targets! : query)
        url.searchParams.set('per-page', '8')
        const data = await directoryJson(url)
        for (const item of array(data.results)) {
          if (named) {
            const affiliations = array(item.last_known_institutions)
            result.people.push({
              name: string(item.display_name),
              institution: affiliations.map((a) => string(a.display_name)).join('; '),
              identifier: string(item.id),
              orcid: string(item.orcid),
              works: [],
              source: 'OpenAlex'
            })
          } else
            for (const authorship of array(item.authorships).slice(0, 2)) {
              const author = object(authorship.author)
              const institutions = array(authorship.institutions)
              if (!institutions.length) continue
              result.people.push({
                name: string(author.display_name),
                institution: institutions.map((i) => string(i.display_name)).join('; '),
                identifier: string(author.id),
                orcid: string(author.orcid),
                works: [
                  {
                    title: string(item.display_name),
                    url: string(item.doi) || string(item.id),
                    year:
                      typeof item.publication_year === 'number' ? item.publication_year : undefined
                  }
                ],
                source: 'OpenAlex'
              })
            }
        }
        return array(data.results).length
      }
    ],
    [
      'Crossref',
      async () => {
        const url = new URL('https://api.crossref.org/works')
        url.searchParams.set('query', query)
        url.searchParams.set('rows', '6')
        if (filters.institution || filters.location)
          url.searchParams.set(
            'query.affiliation',
            [filters.institution, filters.location].filter(Boolean).join(' ')
          )
        if (filters.targets) url.searchParams.set('query.author', filters.targets)
        const data = await directoryJson(url)
        const items = array(object(data.message).items)
        for (const item of items)
          for (const author of array(item.author)
            .filter((a) => array(a.affiliation).length)
            .slice(0, 2)) {
            result.people.push({
              name: [string(author.given), string(author.family)].filter(Boolean).join(' '),
              institution: array(author.affiliation)
                .map((a) => string(a.name))
                .join('; '),
              identifier: string(author.ORCID),
              works: [
                {
                  title: list(item.title)[0] || 'Publication',
                  url: `https://doi.org/${string(item.DOI)}`
                }
              ],
              source: 'Crossref'
            })
          }
        return items.length
      }
    ]
  ]
  if (filters.institution)
    jobs.push([
      'ROR',
      async () => {
        const url = new URL('https://api.ror.org/v2/organizations')
        url.searchParams.set('query', filters.institution)
        const data = await directoryJson(url)
        for (const item of array(data.items).slice(0, 5)) {
          const names = array(item.names)
          const name = names.find((n) => list(n.types).includes('ror_display')) ?? names[0]
          const locations = array(item.locations).map((l) => object(l.geonames_details))
          const homepage = array(item.links).find((l) => l.type === 'website')
          result.institutions.push({
            name: string(name?.value),
            url: string(homepage?.value),
            ror: string(item.id),
            location: locations
              .map((l) =>
                [string(l.name), string(l.country_subdivision_name), string(l.country_name)]
                  .filter(Boolean)
                  .join(', ')
              )
              .join('; ')
          })
        }
        return result.institutions.length
      }
    ])
  await Promise.all(
    jobs.map(async ([name, run]) => {
      try {
        result.providers.push({ name, status: 'Available', count: await run() })
      } catch (e) {
        result.providers.push({
          name,
          status: e instanceof Error ? e.message : 'Unavailable',
          count: 0
        })
      }
    })
  )
  const people = new Map<string, DirectoryPerson>()
  for (const person of result.people) {
    if (!person.name || !person.institution) continue
    const key = (person.name + '|' + person.institution).toLowerCase()
    const prior = people.get(key)
    if (prior) prior.works.push(...person.works)
    else people.set(key, person)
  }
  const normalizeInstitution = (value: string): string =>
    value
      .toLowerCase()
      .replace(/\buniv\.?/g, 'university')
      .replace(/\bof\b/g, '')
      .replace(/[^a-z0-9]/g, '')
  const requested = normalizeInstitution(filters.institution)
  result.people = [...people.values()]
    .filter((person) => !requested || normalizeInstitution(person.institution).includes(requested))
    .slice(0, 15)
  return result
}
