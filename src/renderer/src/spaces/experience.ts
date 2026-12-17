import type { Profile } from './model'
import { keyOf, skills, terms, uniqueTerms } from './tokens'

export interface Experience {
  id: string
  title: string
  role: string
  organization: string
  start: string
  end: string
  current: boolean
  description: string
  skills: string
}

export function blankExperience(id: string): Experience {
  return {
    id,
    title: '',
    role: '',
    organization: '',
    start: '',
    end: '',
    current: false,
    description: '',
    skills: ''
  }
}

export function hasDetails(row: Experience): boolean {
  return !![
    row.title,
    row.description,
    row.role,
    row.organization,
    row.start,
    row.end,
    row.skills
  ].some((v) => v.trim())
}

// Only titles and the user's contribution enter the selectable project facts.
// Dates, organizations and skill notes stay in the structured profile.
function summary(row: Experience): string {
  return [row.title.trim(), row.description.trim()].filter(Boolean).join(' — ').replace(/\s+/g, ' ')
}

export function experiences(profile: Profile): Experience[] {
  const saved = profile.experience ?? []
  const seen = new Set(saved.flatMap((row) => [keyOf(summary(row)), keyOf(row.description)]))
  const added = uniqueTerms(profile.projects.split(/\r?\n/)).filter(
    (line) => !seen.has(keyOf(line))
  )
  let index = 0
  return [
    ...saved,
    ...added.map((description) => {
      while (saved.some((row) => row.id === 'import-' + index)) index++
      return { ...blankExperience('import-' + index++), description }
    })
  ]
}

export function withExperience(profile: Profile, rows: Experience[]): Profile {
  const origins = { ...profile.origins }
  delete origins.projects
  return {
    ...profile,
    origins,
    experience: rows,
    projects: rows.map(summary).filter(Boolean).join('\n')
  }
}

export function tidyExperience(profile: Profile): Profile {
  if (!profile.experience) return profile
  const rows = experiences(profile).filter(hasDetails)
  return { ...profile, experience: rows, projects: rows.map(summary).filter(Boolean).join('\n') }
}

// Keep one experience per line. Commas inside an accomplishment are part of it.
export function mergeProjects(current: string, next: string): string {
  const rows = current.split(/\r?\n/)
  const seen = new Set(rows.map(keyOf))
  const added = uniqueTerms(next.split(/\r?\n/)).filter((v) => !seen.has(keyOf(v)))
  return [current.trimEnd(), ...added].filter(Boolean).join('\n')
}

const courseSkills: [RegExp, string][] = [
  [/\bstatistic(s|al)\b/i, 'Statistics'],
  [/\b(?:data (?:analysis|science|analytics)|statistics)\b/i, 'Data analysis'],
  [/\b(?:research methods|experimental design)\b/i, 'Research design'],
  [/\b(?:programming|computer science)\b/i, 'Programming'],
  [/\b(?:composition|technical writing)\b/i, 'Writing'],
  [/\b(?:public speaking|speech and debate)\b/i, 'Public speaking'],
  [/\b(?:calculus|algebra|geometry)\b/i, 'Mathematics']
]

export function experienceHints(profile: Profile): { options: string[]; course?: string } {
  const courses = [profile, ...(profile.otherSchools ?? [])].flatMap((s) => terms(s.courses ?? ''))
  const used = new Set(terms(profile.skills ?? '').map(keyOf))
  const literal = skills.filter((item) =>
    courses.some((course) =>
      (' ' + keyOf(course).replace(/[^\p{L}\p{N}+#]+/gu, ' ') + ' ').includes(
        ' ' + keyOf(item) + ' '
      )
    )
  )
  const related = courseSkills
    .filter(([pattern]) => courses.some((c) => pattern.test(c)))
    .map(([, name]) => name)
  return {
    options: uniqueTerms([...literal, ...related])
      .filter((v) => !used.has(keyOf(v)))
      .slice(0, 4),
    course: courses.find((c) => /capstone|project|research|seminar|lab\b/i.test(c)) ?? courses[0]
  }
}
