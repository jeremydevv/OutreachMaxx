import { useEffect, useMemo, useState } from 'react'
import type { Suggestion } from '../TokenField'

export type Directory =
  'location' | 'institution' | 'topic' | 'role' | 'skill' | 'school' | 'program' | 'course'
type Row = { value: string; note: string; name: string; aliases: string; region: string }
type Table = Row[]
const cache = new Map<Directory, Promise<Table>>()
const icons = {
  location: 'location',
  institution: 'school',
  topic: 'tag',
  role: 'contacts',
  skill: 'stack',
  school: 'school',
  program: 'cap',
  course: 'book'
} as const
const key = (str: string): string =>
  str
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\d+#]/gu, '')

function unpack(text: string, kind: Directory): Table {
  return text
    .trimEnd()
    .split('\n')
    .map((line) => {
      const [value, note = '', other = ''] = line.split('\t')
      const aliases = other.split('|').filter(Boolean).map(key)
      if (kind === 'institution') {
        const initials = value
          .split(' ')
          .filter((w) => /^\p{Lu}/u.test(w))
          .map((w) => w[0])
          .join('')
        if (initials.length > 1) aliases.push(key(initials))
        if (other) aliases.push(key(other.split('.')[0]))
      }
      return {
        value,
        note,
        name: key(value),
        aliases: aliases.join(' '),
        region: kind === 'school' ? key(note) : ''
      }
    })
}

async function load(kind: Directory): Promise<Table> {
  switch (kind) {
    case 'institution':
      return unpack((await import('./institutions.tsv?raw')).default, kind)
    case 'topic':
      return unpack((await import('./topics.tsv?raw')).default, kind)
    case 'role':
      return unpack((await import('./roles.tsv?raw')).default, kind)
    case 'skill':
      return unpack((await import('./skills.tsv?raw')).default, kind)
    case 'program':
      return unpack((await import('./programs.tsv?raw')).default, kind)
    case 'course':
      return unpack((await import('./course-names.tsv?raw')).default, kind)
    case 'school': {
      const pages = await Promise.all([
        import('./schools-1.tsv?raw'),
        import('./schools-2.tsv?raw'),
        import('./schools-3.tsv?raw')
      ])
      return pages.flatMap((page) => unpack(page.default, kind))
    }
    case 'location': {
      const pages = await Promise.all([
        import('./regions.tsv?raw'),
        import('./cities.tsv?raw'),
        import('./more-cities.tsv?raw'),
        import('./smaller-cities.tsv?raw')
      ])
      return pages.flatMap((page) => unpack(page.default, kind))
    }
  }
}

function search(table: Table, raw: string, kind: Directory): Suggestion[] {
  const q = key(raw)
  if (!q) return []
  const words = kind === 'school' ? raw.split(/\s+/).map(key).filter(Boolean) : []
  const buckets: Suggestion[][] = [[], [], [], [], []]
  for (const row of table) {
    const alias = row.aliases && (' ' + row.aliases + ' ').includes(' ' + q + ' ')
    const score =
      row.name === q
        ? 0
        : alias
          ? 1
          : row.name.startsWith(q)
            ? 2
            : row.name.includes(q) || (q.length >= 3 && row.aliases.includes(q))
              ? 3
              : words.length > 1 &&
                  words.every((w) => row.name.includes(w) || row.region.includes(w))
                ? 4
                : -1
    if (score < 0 || buckets[score].length >= 10) continue
    buckets[score].push({
      value: row.value,
      note: row.note,
      icon: icons[kind],
      directory: kind,
      aliases: row.aliases,
      matched: true,
      rank: score
    })
  }
  return buckets.flat().slice(0, 12)
}

function request(kind: Directory): Promise<Table> {
  const pending = cache.get(kind) ?? load(kind)
  cache.set(kind, pending)
  return pending
}

// Load each index on first use. Free text remains available offline even if a chunk is missing.
export function useDirectory(
  kind: Directory | undefined,
  query: string,
  open: boolean
): Suggestion[] {
  const [index, set] = useState<{ kind: Directory; rows: Table }>()
  useEffect(() => {
    if (!kind || !open || index?.kind === kind) return
    let active = true
    request(kind).then(
      (rows) => {
        if (active) set({ kind, rows })
      },
      () => cache.delete(kind)
    )
    return () => {
      active = false
    }
  }, [kind, open, index])
  return useMemo(
    () => (open && kind && index?.kind === kind ? search(index.rows, query, kind) : []),
    [query, index, kind, open]
  )
}
