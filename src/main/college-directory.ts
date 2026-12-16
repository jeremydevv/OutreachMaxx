import { publicSource, emailAddress } from './outreach-domain'
import { readUniversityPage } from './research'
import type { DiscoveryFilters, DirectoryResult } from './directories'
type FacultyPage = NonNullable<DirectoryResult['facultyPages']>[number]
const visible = (html: string): string =>
  html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim()
export function parseIfasDirectory(html: string, url: string, role = 'Professor'): FacultyPage[] {
  const pages: FacultyPage[] = []
  for (const card of html.split(/<div\s+class=["']col["'][^>]*>/i).slice(1)) {
    const name = visible(
      card.match(/<h5[^>]*class=["'][^"']*emp-name[^"']*["'][^>]*>([\s\S]*?)<\/h5>/i)?.[1] ?? ''
    )
    const title = visible(
      card.match(/<h6[^>]*class=["'][^"']*emp-title[^"']*["'][^>]*>([\s\S]*?)<\/h6>/i)?.[1] ?? ''
    )
    const email = card.match(/href=["']mailto:([^"'?]+)/i)?.[1]
    if (!name || !email || !title.toLowerCase().includes(role.toLowerCase())) continue
    try {
      const address = emailAddress(email)
      const specialty = visible(card.match(/Specialty:\s*([^<]+)/i)?.[0] ?? '')
      pages.push({
        name,
        institution: 'University of Florida',
        url: publicSource(url),
        text: visible(card).slice(0, 12000),
        emails: [address],
        role: title,
        researchExcerpt: specialty,
        source: 'UF/IFAS faculty directory'
      })
    } catch {
      /* Invalid public card is not a verified contact. */
    }
  }
  return pages
}
export async function collegeDirectoryPages(
  filters: DiscoveryFilters,
  onPage?: (page: FacultyPage) => Promise<void>
): Promise<FacultyPage[]> {
  if (!/^(?:university of florida|uf)$/i.test(filters.institution.trim())) return []
  const terms = filters.targets?.trim()
    ? filters.targets
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 3)
    : filters.query
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 3)
  const pages: FacultyPage[] = []
  for (const term of terms) {
    const url = new URL('https://directory.ifas.ufl.edu/searchdir')
    url.searchParams.set('pageID', '0')
    url.searchParams.set('selectID', '1')
    url.searchParams.set('m', '0')
    url.searchParams.set('SearchEmp', term)
    if (!filters.targets?.trim()) url.searchParams.set('expertise', 'ON')
    const html = await readUniversityPage(url.href)
    for (const page of parseIfasDirectory(html, url.href, filters.role ?? 'Professor')) {
      if (pages.some((prior) => prior.emails[0] === page.emails[0])) continue
      pages.push(page)
      await onPage?.(page)
      if (pages.length >= 10) return pages
    }
  }
  return [...new Map(pages.map((p) => [p.emails[0], p])).values()].slice(0, 10)
}
