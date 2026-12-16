import { useEffect, useMemo, useState } from 'react'
import type { Suggestion } from '../TokenField'

export type Directory = 'location' | 'institution'
type Record = { value: string; note: string; name: string; alias: string }
type Table = Record[]
const cache = new Map<Directory, Promise<Table>>()
const key = (str: string): string =>
  str
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\d]/gu, '')

function unpack(text: string): Table {
  return text
    .trim()
    .split('\n')
    .map((line) => {
      const [value, note = '', other = ''] = line.split('\t')
      const acronym = value
        .split(' ')
        .filter((w) => /^\p{Lu}/u.test(w))
        .map((w) => w[0])
        .join('')
      return {
        value,
        note,
        name: key(value),
        alias: key(other.split('.')[0]) + ' ' + key(other) + ' ' + key(acronym)
      }
    })
}
async function load(kind: Directory): Promise<Table> {
  if (kind === 'institution') return unpack((await import('./institutions.tsv?raw')).default)
  const pages = await Promise.all([
    import('./regions.tsv?raw'),
    import('./cities.tsv?raw'),
    import('./more-cities.tsv?raw'),
    import('./smaller-cities.tsv?raw')
  ])
  return pages.flatMap((page) => unpack(page.default))
}
function search(table: Table, raw: string, kind: Directory): Suggestion[] {
  const q = key(raw)
  if (!q) return []
  const buckets: Suggestion[][] = [[], [], [], []]
  for (const row of table) {
    const score =
      row.name === q
        ? 0
        : kind === 'institution' && (' ' + row.alias + ' ').includes(' ' + q + ' ')
          ? 1
          : row.name.startsWith(q)
            ? 2
            : row.name.includes(q)
              ? 3
              : -1
    if (score < 0 || buckets[score].length >= 10) continue
    buckets[score].push({
      value: row.value,
      note: row.note,
      icon: kind === 'institution' ? 'school' : 'location',
      matched: true
    })
  }
  return buckets.flat().slice(0, 12)
}

// Load only the relevant index on first use. Free text stays available if a file is missing.
export function useDirectory(
  kind: Directory | undefined,
  query: string,
  open: boolean
): Suggestion[] {
  const [index, set] = useState<{ kind: Directory; rows: Table }>()
  useEffect(() => {
    if (!kind || !open || index?.kind === kind) return
    let active = true
    const pending = cache.get(kind) ?? load(kind)
    cache.set(kind, pending)
    pending.then(
      (rows) => {
        if (active) set({ kind, rows })
      },
      () => {
        cache.delete(kind)
      }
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
