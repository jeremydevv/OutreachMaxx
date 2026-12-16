/* eslint-disable @typescript-eslint/explicit-function-return-type -- Bundled for a dedicated Node worker. */
import { searchDirectories } from '../src/main/directories'
import { fetchFacultyEvidence } from '../src/main/faculty-directory'
import { publicSource, emailAddress } from '../src/main/outreach-domain'

function list(value, required = false) {
  if (typeof value !== 'string' || value.length > 600 || /[@\n\r]|:\/\//.test(value))
    throw Error('Invalid search terms')
  const values = value
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean)
  if (required && !values.length) throw Error('Missing search terms')
  return values
}

// No account IDs, profile, documents, addresses, arbitrary URLs or cookies cross this bridge.
export function requestFields(raw) {
  const institutions = list(raw.institution)
  if (institutions.length > 3) throw Error('Choose up to three institutions.')
  return {
    topics: list(raw.topics, true),
    keywords: list(raw.keywords),
    institutions: institutions.length ? institutions : [''],
    locations: list(raw.locations),
    roles: list(raw.roles, true).map((r) => r.replace(/ies$/, 'y').replace(/s$/, '')),
    sources: list(raw.sources, true),
    all: raw.all === true
  }
}

const norm = (s) =>
  s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}0-9]+/gu, ' ')
    .trim()
const includes = (value, query) => (' ' + norm(value) + ' ').includes(' ' + norm(query) + ' ')

export function evidenceRows(result, filters) {
  const rows = []
  for (const page of result.facultyPages || []) {
    try {
      const url = publicSource(page.url)
      const host = new URL(url).hostname
      const direct =
        page.source === 'UF/IFAS faculty directory' && host === 'directory.ifas.ufl.edu'
      const name = page.name.trim()
      if (!name || name.length > 120 || page.emails.length !== 1 || !page.institution) continue
      const email = emailAddress(page.emails[0])
      const [local, domain] = email.split('@')
      if (
        /^(info|office|admin|contact|help|support|webmaster|admissions|department|media|news|press|faculty)$/i.test(
          local
        )
      )
        continue
      const text = page.text
      const person = norm(name).split(' ')
      if (person.length < 2 || !person.every((w) => w.length <= 1 || includes(text, w))) continue
      const org = page.institution.split(';')[0].trim()
      if (!org || org.length > 160) continue
      // An ambiguous page is not a person. Require an official card or a unique
      // institutional address tied to this name, plus visible affiliation evidence.
      if (
        !direct &&
        (!(host === domain || host.endsWith('.' + domain)) ||
          !includes(text, org) ||
          !norm(local).replaceAll(' ', '').includes(person.at(-1)))
      )
        continue
      if (
        !filters.institutions.some(
          (i) => !i || includes(org, i) || (direct && i.toLowerCase() === 'uf')
        )
      )
        continue
      const role = filters.roles.find((r) => includes(page.role || text, r))
      if (!role) continue
      const terms = filters.topics.filter((t) => includes(text, t))
      if (!terms.length) continue
      if (
        filters.keywords.length &&
        !(filters.all
          ? filters.keywords.every((t) => includes(text, t))
          : filters.keywords.some((t) => includes(text, t)))
      )
        continue
      const place = [
        direct ? 'Florida United States' : '',
        text,
        ...result.institutions
          .filter((item) => norm(item.name) === norm(org))
          .map((item) => item.location)
      ].join(' ')
      const location = filters.locations.find((l) =>
        includes(place, l.replace(/\s+\([A-Z0-9-]{1,6}\)$/, ''))
      )
      const general =
        filters.locations.some((l) =>
          /^(?:USA?|United States|United States of America)$/i.test(l)
        ) && host.endsWith('.edu')
      if (filters.locations.length && !location && !general) continue
      const evidence = page.researchExcerpt?.replace(/^specialty:\s*/i, '').trim()
      const area = evidence && evidence.length <= 96 ? evidence : terms[0]
      const source = direct ? 'UF/IFAS faculty directory' : 'University page via ORCID'
      const score = Math.min(
        100,
        75 +
          Math.round((15 * terms.length) / filters.topics.length) +
          (location || direct ? 5 : 0) +
          (direct ? 5 : 0)
      )
      rows.push({
        name,
        email,
        org,
        role: page.role || role,
        region: direct ? 'Florida' : location || 'Not listed',
        area,
        source,
        website: url,
        score,
        rationale:
          source +
          ' lists a matching ' +
          role.toLowerCase() +
          ' and email. Matched ' +
          terms.join(', ') +
          '.'
      })
    } catch {
      // Reject individual malformed records without losing other results.
    }
  }
  return rows
}

export async function discover(raw) {
  const fields = requestFields(raw)
  let available = false
  const results = []
  for (const institution of fields.institutions) {
    const f = {
      query: [...fields.keywords, ...fields.topics].join(', '),
      location: fields.locations.join(', '),
      institution,
      role: fields.roles.length === 1 ? fields.roles[0] : '',
      remote: false
    }
    const directory = await searchDirectories(f)
    const result = await fetchFacultyEvidence(
      directory,
      fields.sources.includes('Publications') && fields.sources.length === 1 ? undefined : f
    )
    if (result.providers.some((p) => p.status === 'Available')) available = true
    results.push(...evidenceRows(result, fields))
  }
  if (!available) throw Error('Public sources unavailable.')
  return results
}
