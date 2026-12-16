import type { DirectoryResult, DiscoveryFilters } from '../../src/main/directories'
export function discoveryKey(filters: DiscoveryFilters): string {
  return JSON.stringify(filters)
}
export async function searchDirectories(): Promise<DirectoryResult> {
  return {
    people: [
      {
        name: 'Directory Researcher',
        institution: 'Example University',
        identifier: 'https://openalex.org/fixture',
        works: [{ title: 'Water quality model', url: 'https://doi.org/10.0/fixture' }],
        source: 'OpenAlex'
      }
    ],
    institutions: [],
    providers: [
      { name: 'OpenAlex', status: 'Available', count: 1 },
      { name: 'Crossref', status: 'Available', count: 0 },
      { name: 'ROR', status: 'Available', count: 0 }
    ],
    at: new Date().toISOString()
  }
}
