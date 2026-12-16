import { collegeDirectoryPages } from './college-directory'
import { directoryJson, type DirectoryResult, type DiscoveryFilters } from './directories'
import { publicSource } from './outreach-domain'
import { readUniversityPage } from './research'

// ORCID public researcher URLs connect a research-directory identity to an official faculty page.
// The model extracts facts from fetched evidence; it never has to guess a URL or email address.
export async function fetchFacultyEvidence(
  result: DirectoryResult,
  filters?: DiscoveryFilters,
  onPage?: (page: NonNullable<DirectoryResult['facultyPages']>[number]) => Promise<void>
): Promise<DirectoryResult> {
  const pages: NonNullable<DirectoryResult['facultyPages']> = []
  if (filters) {
    try {
      const structured = await collegeDirectoryPages(filters, onPage)
      if (structured.length)
        return {
          ...result,
          facultyPages: structured,
          providers: [
            ...result.providers,
            { name: 'UF/IFAS faculty directory', status: 'Available', count: structured.length }
          ]
        }
    } catch {
      /* Preserve research APIs when a college directory is unavailable. */
    }
  }
  const visited = new Set<string>()
  let records = 0
  for (let index = 0; index < Math.min(result.people.length, 10); index += 3) {
    await Promise.all(
      result.people.slice(index, index + 3).map(async (person) => {
        try {
          let orcid =
            person.orcid ||
            (person.identifier?.startsWith('https://orcid.org/') ? person.identifier : '')
          if (!orcid && /^https:\/\/openalex.org\/A\d+$/.test(person.identifier ?? '')) {
            const record = await directoryJson(
              new URL('https://api.openalex.org/authors/' + person.identifier!.split('/').at(-1))
            )
            orcid = typeof record.orcid === 'string' ? record.orcid : ''
          }
          if (!orcid) {
            const url = new URL('https://api.openalex.org/authors')
            url.searchParams.set('search', person.name)
            url.searchParams.set('per-page', '3')
            const authors = await directoryJson(url)
            const matches = Array.isArray(authors.results)
              ? (authors.results as {
                  display_name?: string
                  orcid?: string
                  last_known_institutions?: { display_name?: string }[]
                }[])
              : []
            const normalize = (value: string): string =>
              value
                .toLowerCase()
                .normalize('NFKD')
                .replace(/[\u0300-\u036f]/g, '')
                .replace(/[^a-z0-9]/g, '')
            const match = matches.find(
              (author) => normalize(author.display_name ?? '') === normalize(person.name)
            )
            if (match?.orcid) orcid = match.orcid
          }
          const id = orcid?.match(/^https?:\/\/orcid.org\/(\d{4}-\d{4}-\d{4}-[\dX]{4})$/)?.[1]
          if (!id) return
          const record = await directoryJson(new URL(`https://pub.orcid.org/v3.0/${id}/person`))
          records++
          const urls =
            (record['researcher-urls'] as { 'researcher-url'?: { url?: { value?: string } }[] })?.[
              'researcher-url'
            ] ?? []
          for (const link of urls.slice(0, 8)) {
            let url: string
            try {
              url = publicSource(link.url?.value)
            } catch {
              continue
            }
            if (visited.has(url)) continue
            visited.add(url)
            const html = await readUniversityPage(url)
            const visible = html
              .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
              .replace(/<!--[\s\S]*?-->/g, '')
            const emails = [
              ...new Set(
                (
                  visible
                    .replace(/&#(?:64|x40);/gi, '@')
                    .replace(/&#(?:46|x2e);/gi, '.')
                    .match(/[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? []
                ).map((email) => email.toLowerCase())
              )
            ].slice(0, 20)
            const text = visible
              .replace(/<[^>]+>/g, ' ')
              .replace(/&nbsp;/gi, ' ')
              .replace(/&amp;/gi, '&')
              .replace(/&quot;/gi, '"')
              .replace(/&#39;/g, "'")
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 18000)
            pages.push({ name: person.name, institution: person.institution, url, text, emails })
            break
          }
        } catch {
          /* A private or unavailable researcher URL remains an unverified lead. */
        }
      })
    )
  }
  return {
    ...result,
    facultyPages: pages,
    providers: [
      ...result.providers,
      {
        name: 'ORCID faculty links',
        status: records ? 'Available' : 'No public faculty links found',
        count: pages.length
      }
    ]
  }
}
