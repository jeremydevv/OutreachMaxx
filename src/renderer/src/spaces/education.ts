import { keyOf, terms, uniqueTerms } from './tokens'
import type { Profile, Contact, Goal } from './model'

export const academicFields = [
  'school',
  'level',
  'program',
  'start',
  'end',
  'grade',
  'scale',
  'gradeType',
  'rank',
  'classSize',
  'courses',
  'awards'
] as const
export type AcademicField = (typeof academicFields)[number]
export type ImportField = AcademicField | 'name' | 'skills' | 'interests' | 'projects'
export type DocumentKind = 'Résumé' | 'Transcript'
export type Provenance = Partial<Record<ImportField, DocumentKind>>
export interface Education {
  school: string
  level: string
  program?: string
  start?: string
  end?: string
  grade?: string
  gradeType?: string
  scale?: string
  rank?: string
  classSize?: string
  courses?: string
  awards?: string
  origins?: Provenance
}
export const highlightLabels = {
  school: 'School',
  program: 'Program',
  projects: 'Project',
  courses: 'Coursework',
  skills: 'Skills',
  awards: 'Awards'
}
export type Highlight = keyof typeof highlightLabels
export const allHighlights = Object.keys(highlightLabels) as Highlight[]
export const defaultHighlights: Highlight[] = ['school', 'projects']

export function schoolOf(profile: Profile): Education {
  // Keep profile-only fields out of a secondary school, even after a primary switch.
  const school: Education = { school: profile.school, level: profile.level, origins: {} }
  for (const field of academicFields) {
    if (profile[field]) school[field] = profile[field]!
    if (profile.origins?.[field]) school.origins![field] = profile.origins[field]
  }
  return school
}
export function withPrimary(profile: Profile, school: Education): Profile {
  const next = { ...profile, origins: { ...profile.origins } }
  for (const field of academicFields) {
    const value = school[field]
    if (value) next[field] = value
    else if (field === 'school' || field === 'level') next[field] = ''
    else delete next[field]
    if (school.origins?.[field]) next.origins[field] = school.origins[field]
    else delete next.origins[field]
  }
  return next
}
export function makePrimary(profile: Profile, index: number): Profile {
  const other = [...(profile.otherSchools ?? [])]
  if (!other[index]) return profile
  const school = other[index]
  if (profile.school) other[index] = schoolOf(profile)
  else other.splice(index, 1)
  return { ...withPrimary(profile, school), otherSchools: other }
}

export function gradeSummary(s: Education): string {
  return [s.grade && [s.grade, s.scale].filter(Boolean).join(' / '), s.grade && s.gradeType]
    .filter(Boolean)
    .join(' · ')
}
export function rankSummary(s: Education): string {
  return s.rank
    ? 'Rank ' + [s.rank, s.classSize].filter(Boolean).join(' of ')
    : s.classSize
      ? 'Class of ' + s.classSize + ' students'
      : ''
}
export function academicSummary(s: Education): string {
  return (
    [gradeSummary(s), rankSummary(s), s.awards?.trim() && 'Awards'].filter(Boolean).join(' · ') ||
    'Optional grades, rank and awards'
  )
}
export function schoolDescription(s: Education): string {
  const period =
    s.start && s.end
      ? s.start + '–' + s.end
      : s.start
        ? 'Since ' + s.start
        : s.end
          ? 'Class of ' + s.end
          : ''
  return [s.level, s.program, period].filter(Boolean).join(' · ')
}

export function selectedHighlights(profile: Profile): Highlight[] {
  return (profile.draftFields ?? defaultHighlights).filter((f) => profile[f]?.trim())
}
export type DraftSource = Highlight | 'name'
interface Fragment {
  field: DraftSource
  prefix: string
  value: string
  suffix: string
}

// The editor and local draft builder use the same allow-list and same recipient.
// Grades, rank and unrelated document text are never candidates.
export interface Audience {
  person: Pick<Contact, 'name' | 'area' | 'role' | 'org' | 'department'>
  goal: Goal
}

function words(text: string): string[] {
  return (
    keyOf(text)
      .match(/[\p{L}\p{N}+#]{3,}/gu)
      ?.filter(
        (w) => !['for', 'the', 'and', 'with', 'from', 'your', 'our', 'how', 'this'].includes(w)
      ) ?? []
  )
}

function background(profile: Profile, audience?: Audience): { field: Highlight; value: string }[] {
  const { person, goal } = audience ?? {}
  const keywords = new Set(words([person?.area, person?.role, person?.department].join(' ')))
  // Use related vocabulary only to rank the user's own text. Never add the terms to their profile.
  const related = [
    ['sleep', 'memory', 'recall', 'circadian', 'cognitive', 'neuroscience'],
    ['analytics', 'data', 'analysis', 'statistics', 'python', 'visualization', 'sql'],
    ['frontend', 'react', 'javascript', 'html', 'css', 'typescript'],
    ['software', 'coding', 'programming', 'python', 'java'],
    ['design', 'figma', 'graphics', 'typography'],
    ['biology', 'genetics', 'anatomy', 'physiology']
  ]
  const adjacent = new Set(related.filter((group) => group.some((w) => keywords.has(w))).flat())
  const candidates = selectedHighlights(profile)
    .flatMap((field) => {
      if (field === 'school') return []
      const raw = profile[field]?.trim() ?? ''
      const rows =
        field === 'courses' || field === 'skills'
          ? terms(raw)
          : raw
              .split(/\r?\n/)
              .map((s) => s.trim())
              .filter(Boolean)
      const ranked = rows
        .map((value) => ({
          value,
          score: words(value).reduce(
            (n, w) => n + (keywords.has(w) ? 3 : adjacent.has(w) ? 1 : 0),
            0
          )
        }))
        .sort((a, b) => b.score - a.score)
      const best = ranked[0]
      if (!best) return []
      if (audience && best.score === 0 && (field === 'projects' || field === 'courses')) return []
      if (field === 'projects' && best.value.length > 360) return []
      const weight =
        goal === 'Research'
          ? { projects: 5, courses: 4, program: 3, skills: 2, awards: 1 }
          : { skills: 5, projects: 4, program: 3, courses: 2, awards: 1 }
      // A research project can be multi-line. Never paste a whole project list into a message.
      return [{ field, value: best.value, score: best.score * 10 + weight[field] }]
    })
    .sort((a, b) => b.score - a.score)
  return candidates.slice(
    0,
    candidates[1]?.score >= 10 ||
      (candidates.length === 2 && !profile.draftFields?.includes('school'))
      ? 2
      : 1
  )
}

export function introduction(profile: Profile, audience?: Audience): Fragment[] {
  const allow = selectedHighlights(profile)
  const parts: Fragment[] = []
  function add(field: DraftSource, prefix: string, value: string): void {
    if (!value) return
    const suffix = (field === 'name' && allow.includes('school')) || /[.!?]$/.test(value) ? '' : '.'
    parts.push({ field, prefix, value, suffix })
  }
  add('name', 'I’m ', profile.name.trim())
  if (allow.includes('school'))
    add('school', profile.name.trim() ? 'from ' : 'I’m at ', profile.school.trim())
  for (const { field, value } of background(profile, audience)) {
    const intro = {
      school: '',
      program: 'My program is ',
      projects: /^(?:I[’' ]|We |My )/i.test(value) ? '' : 'One of my projects is ',
      courses: 'My coursework includes ',
      skills: 'I have experience with ',
      awards: 'My honors include '
    }
    add(field, intro[field], value)
  }
  return parts
}

// Production uses this same selection in the profile preview and the provider
// request. Only the most relevant project or course is included per field.
export function draftFacts(
  profile: Profile,
  person?: Contact,
  goal?: Goal
): { field: Highlight; value: string }[] {
  const audience =
    person && goal
      ? {
          goal,
          person: {
            ...person,
            area: [person.area, person.evidence?.excerpt].filter(Boolean).join(' ')
          }
        }
      : undefined
  const fields = background(profile, audience)
  if (selectedHighlights(profile).includes('school'))
    fields.unshift({ field: 'school', value: profile.school.trim() })
  return fields
    .map(({ field, value }) => ({
      field,
      value: value
        .replace(/[\w.+-]+@[\w.-]+/g, '')
        .replace(/https?:\/\/\S+/gi, '')
        .replace(/\p{Cc}/gu, ' ')
        .trim()
        .slice(0, 500)
    }))
    .filter((f) => f.value)
}

export function personalCopy(
  profile: Profile,
  audience?: Audience
): { intro: string; background: string } {
  const intro: string[] = [],
    background: string[] = []
  for (const { field, prefix, value, suffix } of introduction(profile, audience)) {
    const target = field === 'name' || field === 'school' ? intro : background
    target.push(prefix + value + suffix)
  }
  return { intro: intro.join(' '), background: background.join(' ') }
}

export function outreach({ person: p, goal }: Audience): {
  subject: string
  connection: string
  request: string
} {
  const area =
    p.area.trim() || p.department?.trim() || (goal === 'Research' ? 'your research' : 'your field')
  const topic = /^[A-Z]{2}|[A-Z].*[A-Z]/.test(area) ? area : area[0].toLowerCase() + area.slice(1)
  const group =
    p.department?.trim() && p.department !== p.org ? p.department + ' (' + p.org + ')' : p.org
  const hiring = /recruit|hiring|talent|coordinator|human resources/i.test(p.role)
  // Stable phrasing keeps a profile example and the draft it previews in agreement.
  const seed = Array.from(p.name + ' ' + p.org + ' ' + topic).reduce(
    (n, c) => (n * 31 + c.charCodeAt(0)) >>> 0,
    0
  )
  const choose = (...options: string[]): string => options[seed % options.length]
  if (goal === 'Research') {
    const mentor = /professor|investigator|director|faculty/i.test(p.role)
    return {
      subject: choose(
        'Research on ' + topic + ' at ' + p.org,
        'Research opportunities · ' + area,
        'Research question about ' + topic
      ),
      connection: mentor
        ? choose(
            'I’m writing about your work on ' + topic + ' at ' + group + '.',
            'I’d like to contribute to research on ' + topic + ' at ' + group + '.',
            'I’m interested in how your group at ' + p.org + ' studies ' + topic + '.'
          )
        : 'I’m looking for a way to get involved in ' + topic + ' research at ' + group + '.',
      request: mentor
        ? choose(
            'Do you have a project where a student could help with data collection or analysis?',
            'Are you taking on students for any upcoming projects?',
            'Would you have time for a short conversation about how a student could contribute to your group?',
            'Is there a paper you’d suggest I read before asking about a research position?'
          )
        : 'Could you point me to the person who coordinates student research in this area?'
    }
  }
  if (goal === 'Internship')
    return {
      subject: 'Internship inquiry · ' + area + ' at ' + p.org,
      connection: choose(
        'I’m looking for an internship focused on ' +
          topic +
          ' and wanted to ask about ' +
          group +
          '.',
        'I’d like to learn about internship opportunities in ' + topic + ' at ' + group + '.'
      ),
      request: hiring
        ? choose(
            'When do you begin reviewing applications for this area?',
            'Is there a particular team or internship posting I should follow?',
            'What would be most useful to include with an application?'
          )
        : 'What would you like to see in a sample project from a prospective intern?'
    }
  return {
    subject: area + ' roles at ' + p.org,
    connection: hiring
      ? choose(
          'I’m exploring roles in ' + topic + ' at ' + group + '.',
          'I’d like to apply for a position focused on ' + topic + ' at ' + group + '.'
        )
      : 'I’m interested in the work your team does on ' + topic + ' at ' + group + '.',
    request: hiring
      ? choose(
          'Which openings would you suggest I look at first?',
          'Would a portfolio or a short work sample be more helpful when applying?',
          'Are you currently considering candidates for early-career positions in this area?'
        )
      : 'Would you have a few minutes to discuss the skills your team looks for in a new hire?'
  }
}
export function mergeTerms(saved: string | undefined, next: string): string {
  return uniqueTerms([...terms(saved || ''), ...terms(next)]).join(', ')
}
export const sameSchool = (a: string, b: string): boolean => keyOf(a) === keyOf(b)
