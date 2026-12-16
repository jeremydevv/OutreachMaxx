import type { Profile } from './model'
import { keyOf, skills, terms, uniqueTerms } from './tokens'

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
