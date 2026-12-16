import {
  academicFields,
  mergeTerms,
  sameSchool,
  schoolOf,
  withPrimary,
  type AcademicField,
  type DocumentKind,
  type Education,
  type ImportField
} from './education'
import { keyOf } from './tokens'
import { experiences, mergeProjects, tidyExperience } from './experience'
import type { Profile } from './model'

export interface Finding {
  field: ImportField
  value: string
  evidence: string
}
export interface DocumentFacts {
  kind: DocumentKind
  findings: Finding[]
  // Different schools in one résumé must be reviewed separately.
  additionalEducation?: Finding[][]
  partial?: boolean
}
export const fieldLabels: Record<ImportField, string> = {
  name: 'Full name',
  school: 'School',
  level: 'Level',
  program: 'Program',
  start: 'Start year',
  end: 'Graduation year',
  grade: 'GPA or grade',
  gradeType: 'GPA type',
  scale: 'Scale',
  rank: 'Class rank',
  classSize: 'Class size',
  courses: 'Coursework',
  awards: 'Awards',
  skills: 'Skills',
  interests: 'Interests',
  projects: 'Projects and experience'
}
const performanceFields: ImportField[] = ['grade', 'gradeType', 'scale']
const rankFields: ImportField[] = ['rank', 'classSize']
const sensitive = [...performanceFields, ...rankFields]
export function groupedFields(f: ImportField): ImportField[] {
  if (performanceFields.includes(f)) return performanceFields
  if (rankFields.includes(f)) return rankFields
  return [f]
}
export const fieldLimits: Record<ImportField, number> = {
  name: 92,
  school: 160,
  level: 30,
  program: 160,
  start: 4,
  end: 4,
  grade: 12,
  gradeType: 16,
  scale: 12,
  rank: 10,
  classSize: 10,
  courses: 900,
  awards: 160,
  skills: 320,
  interests: 320,
  projects: 8000
}
export const isGrade = (field: ImportField): boolean => sensitive.includes(field)
const isList = (field: ImportField): boolean => ['courses', 'skills', 'interests'].includes(field)
const academic = (field: ImportField): field is AcademicField =>
  academicFields.includes(field as AcademicField)
const noContact =
  /@|(?:https?:\/\/|www\.)|(?:student|school|state|learner|campus)\s*(?:id|number|#)|social security|date of birth|\bdob\b|address\s*:|\b\d{3}[-. ]?\d{2}[-. ]?\d{4}\b|\d{7,}/i
const schoolPattern =
  /\b(?:university|college|high school|secondary school|academy|institute of technology|polytechnic|school of)\b/i
const numYear = /^(?:19|20)\d{2}$/
const strip = (s: string): string =>
  s
    .replace(/^[\s*#•\-–—]+/, '')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim()
const valid = (s: string): boolean => s.length > 0 && !noContact.test(s) && !/\p{Cc}/u.test(s)

// Deterministic local hints only. Each proposed detail is reviewed before use.
// Each candidate points to its source line while the review sheet is open.
export function readFindings(text: string, filename = ''): DocumentFacts {
  const clean = text.slice(0, 60000)
  const rawLines = clean.split(/\r\n?|\n/)
  const lines = rawLines
    .slice(0, 2600)
    .map((raw) => strip(raw.slice(0, 800)))
    .filter(valid)
  const kind: DocumentKind =
    /transcript|academic record|course\s+(?:code|title|number)\s+.*(credits?|grade)/i.test(
      filename + '\n' + clean.slice(0, 4000)
    )
      ? 'Transcript'
      : 'Résumé'
  const primary = new Map<ImportField, Finding>()
  let fields = primary
  const schools = [primary]
  let truncated = false
  const add = (field: ImportField, value: string | undefined, evidence: string): void => {
    if (!value) return
    const v = strip(value)
    if (!valid(v)) return
    if (v.length > fieldLimits[field]) {
      truncated = true
      return
    }
    const collection = academic(field) ? fields : primary
    const prior = collection.get(field)
    if (prior) {
      if (!isList(field) && field !== 'projects') return
      const combined =
        field === 'projects' ? mergeProjects(prior.value, v) : mergeTerms(prior.value, v)
      if (combined.length > fieldLimits[field]) {
        truncated = true
        return
      }
      prior.value = combined
      if (!prior.evidence.includes(evidence) && prior.evidence.length < 420)
        prior.evidence += '\n' + evidence
      return
    }
    collection.set(field, { field, value: v, evidence })
  }
  let section = ''
  for (const line of lines) {
    const heading = line.match(
      /^(education|(?:technical |core |laboratory |professional )?skills|research interests|interests|(?:selected |academic |research |personal |capstone )?projects?|(?:work |professional |research |volunteer )?experience|awards|honors|courses|certifications|languages|references|activities|summary|publications|(?:relevant )?coursework)\s*:?\s*$/i
    )
    if (heading) {
      section = heading[1].toLowerCase()
      continue
    }
    const explicit = line.match(
      /^(?:school|school name|institution|university|college)\s*[:|]\s*([^|]+)/i
    )
    const name = line.match(
      /^(?:student(?: name)?|full name|name)\s*[:|]\s*([\p{L} .'\u2019-]{2,80})$/iu
    )
    add('name', name?.[1], line)
    const likely =
      explicit?.[1] ||
      ((kind === 'Transcript' || !section || section === 'education' || /course/.test(section)) &&
      schoolPattern.test(line) &&
      !/:/.test(line) &&
      line.length < 130 &&
      !/^(?:course|skills?|AP|official|transcript|high school diploma|level)\b/i.test(line)
        ? line.split(/\s*[|·]\s*|\s+[–—-]\s+|,\s+(?=[A-Z])|(?:19|20)\d\d/)[0]
        : '')
    const title = likely
      ?.replace(
        /\s+(?:transcript|academic record|official transcript|unofficial transcript)\s*$/i,
        ''
      )
      .trim()
    if (title && title.length > 3 && !/^high school$/i.test(title)) {
      const existing = schools.find((s) => sameSchool(s.get('school')?.value || '', title))
      if (existing) fields = existing
      else if (fields.has('school')) {
        fields = new Map()
        // Limit the number of separate records a single document can propose.
        if (schools.length < 8) schools.push(fields)
        else truncated = true
        if (kind === 'Résumé') section = 'education'
      }
      add('school', title, line)
      if (/\b(?:high school|secondary school)\b/i.test(title)) add('level', 'High school', line)
    }
    const level = line.match(
      /^(?:education(?:al)? )?level\s*:\s*(high school|undergraduate|graduate|professional)/i
    )
    if (level) add('level', level[1][0].toUpperCase() + level[1].slice(1).toLowerCase(), line)
    const program = line.match(
      /^(?:major|degree|concentration|program(?: of study)?)\s*[:|]\s*([^|]+)/i
    )
    add(
      'program',
      program?.[1] ||
        line.match(
          /^(?:B\.?S\.?|B\.?A\.?|M\.?S\.?|Bachelor(?: of [A-Za-z]+)?|Master(?: of [A-Za-z]+)?)\s+in\s+[^|,]+/i
        )?.[0],
      line
    )
    const years = line.match(
      /\b((?:19|20)\d{2})\s*(?:-|–|—|to)\s*(?:(?:May|June|Dec(?:ember)?)\s*)?((?:19|20)\d{2}|present)\b/i
    )
    if (years && (title || section === 'education' || kind === 'Transcript')) {
      add('start', years[1], line)
      if (numYear.test(years[2])) add('end', years[2], line)
    }
    const graduation = line.match(
      /(?:class of|graduation(?: year| date)?|graduating|expected(?: graduation)?|graduate(?:d)?)\s*[:|]?\s*(?:[A-Za-z]+\s+)?((?:19|20)\d{2})\b/i
    )
    add('end', graduation?.[1], line)
    const grade = line.match(
      /\b(?:(unweighted|weighted)\s+)?(?:cumulative\s+|overall\s+)?(?:gpa|grade point average)(?:\s*\(?(weighted|unweighted)\)?)?\s*[:=|]?\s*(\d{1,3}(?:\.\d{1,4})?%?)(?:\s*(?:\/|out of|of)\s*(\d{1,3}(?:\.\d{1,2})?))?/i
    )
    if (grade && !fields.has('grade')) {
      add('grade', grade[3], line)
      add('scale', grade[4], line)
      const weight = grade[1] || grade[2]
      if (weight)
        add('gradeType', weight.toLowerCase() === 'weighted' ? 'Weighted' : 'Unweighted', line)
    }
    const rank = line.match(
      /\b(?:class\s+)?rank\s*[:|#]?\s*(\d{1,5})(?:\s*(?:of|\/|out of)\s*(\d{1,5}))?/i
    )
    if (rank && !fields.has('rank')) {
      add('rank', rank[1], line)
      add('classSize', rank[2], line)
    }
    const courseLabel = line.match(
      /^(?:relevant\s+)?(?:courses?|coursework|classes)\s*[:|]\s*(.+)/i
    )
    const courseRow = line.match(
      /^(?:(?:[A-Z]{2,8}[\s-]?\d{2,5}[A-Z]?|\d{3,6})\s+)?([A-Za-z][A-Za-z'’&:. \d-]{2,70}?)\s+(?:[A-DF][+-]?|P|IP|\d{2,3}%)\b[+-]?(?:\s+\d+(?:\.\d+)?){0,3}$/
    )
    if (courseLabel) add('courses', courseLabel[1], line)
    else if (courseRow && (kind === 'Transcript' || /course/.test(section)))
      add('courses', courseRow[1], line)
    const list = line.match(
      /^(?:(?:technical|core|research|academic|selected|work|professional|capstone|final|senior|laboratory)\s+)?(skills?|interests?|projects?|experience|awards?|honors)\s*[:|]\s*(.+)/i
    )
    const group = (list?.[1] || section).toLowerCase()
    // Only explicit transcript entries qualify. Course names may prompt a
    // suggestion later, but a course or grade never asserts proficiency.
    if (kind === 'Transcript' && !(list && /skill|project/.test(group))) continue
    if (
      grade ||
      rank ||
      courseLabel ||
      courseRow ||
      /^(?:credit|grade|student|total|cumulative|semester|term)\b/i.test(line)
    )
      continue
    if (!list && (title || name || program || level || graduation || years)) continue
    const v = list?.[2] || line
    if (/\b(?:gpa|class rank|grade\s*[:|]|credits?\s*[:|])\b/i.test(v)) continue
    if (/skill/.test(group)) {
      const items = v.replace(
        /^(?:languages?|tools?|software|programming(?: languages?)?|frameworks?|technologies|libraries)\s*:\s*/i,
        ''
      )
      add('skills', items.replace(/\s*[•·|]\s*/g, ', '), line)
    } else if (/interest/.test(group)) add('interests', v, line)
    else if (/award|honor/.test(group)) add('awards', v, line)
    else if (/project|experience/.test(group)) add('projects', v, line)
    else if (/course/.test(group) && !courseRow) add('courses', v, line)
  }
  // A résumé often starts with a name on its own, above contact details or
  // Education. Never use a filename, an institution or a later project heading.
  const first = rawLines.find((line) => !!line.trim())?.trim() || ''
  if (
    kind === 'Résumé' &&
    !primary.has('name') &&
    primary.size > 0 &&
    /^(?:[\p{Lu}][\p{L}\p{M}'’.-]*\s+){1,3}[\p{Lu}][\p{L}\p{M}'’.-]+$/u.test(first) &&
    !/\b(?:résumé|resume|curriculum|vitae?|education|academics?|student|university|college|school|institute|academy|engineering|engineer|science|research|researcher|experience|summary|contact|skills|projects?|profile|application|transcript|record)\b/i.test(
      first
    ) &&
    /\b(?:education|academic background|experience|skills|summary|high school|university|college)\b|@/i.test(
      rawLines.slice(1, 8).join('\n')
    )
  )
    add('name', first, first)
  return {
    kind,
    findings: Array.from(primary.values()),
    additionalEducation: schools.slice(1).map((s) => Array.from(s.values())),
    partial: truncated || text.length > 60000 || rawLines.length > 2600
  }
}

export function recordsForReview(doc: DocumentFacts): DocumentFacts[] {
  return [doc.findings, ...(doc.additionalEducation ?? [])].map((findings) => ({
    kind: doc.kind,
    findings,
    partial: doc.partial
  }))
}

export function destinationFor(profile: Profile, findings: Finding[]): string {
  const school = findings.find((f) => f.field === 'school')?.value
  if (!school || sameSchool(profile.school, school)) return 'primary'
  const n = profile.otherSchools?.findIndex((s) => sameSchool(s.school, school)) ?? -1
  return n < 0 ? (profile.school ? 'new' : 'primary') : String(n)
}
interface SuggestionRow extends Finding {
  current: string
  next: string
  conflict: boolean
  unchanged: boolean
  locked: boolean
  blocked: boolean
  tooLong: boolean
  checked: boolean
}
export function reviewFindings(p: Profile, findings: Finding[], to: string): SuggestionRow[] {
  const school =
    to === 'primary' ? schoolOf(p) : to === 'new' ? undefined : p.otherSchools?.[Number(to)]
  const target = findings.find((f) => f.field === 'school')
  const differentSchool = !!target && !!school?.school && !sameSchool(school.school, target.value)
  return findings.map((f) => {
    const current = (academic(f.field) ? school?.[f.field] : p[f.field])?.trim() || ''
    const next =
      f.field === 'projects'
        ? mergeProjects(current, f.value)
        : isList(f.field)
          ? mergeTerms(current, f.value)
          : f.value.trim()
    const unchanged = keyOf(current) === keyOf(next)
    const conflict = !!current && f.field !== 'projects' && !isList(f.field) && !unchanged
    const locked = isGrade(f.field)
    const wrongRecord = differentSchool && academic(f.field)
    const blocked = wrongRecord && f.field === 'school'
    const tooLong = next.length > fieldLimits[f.field]
    return {
      ...f,
      current,
      next,
      conflict,
      unchanged,
      locked,
      blocked,
      tooLong,
      checked: !blocked && !wrongRecord && !tooLong && !locked && !conflict && !unchanged
    }
  })
}
export function applyFindings(
  p: Profile,
  doc: DocumentFacts,
  to: string,
  selected: ImportField[]
): Profile {
  const others = [...(p.otherSchools ?? [])]
  if (to !== 'primary' && to !== 'new' && !others[Number(to)]) return p
  if (to === 'new' && (!selected.includes('school') || destinationFor(p, doc.findings) !== 'new'))
    return p
  const result = { ...p, origins: { ...p.origins } }
  const school: Education =
    to === 'primary'
      ? schoolOf(p)
      : to === 'new'
        ? { school: '', level: '' }
        : { ...others[Number(to)] }
  school.origins = { ...school.origins }
  const reviewed = reviewFindings(p, doc.findings, to)
  const rows = reviewed.filter(
    (f) => selected.includes(f.field) && !f.unchanged && !f.blocked && !f.tooLong && !!f.next.trim()
  )
  if (!rows.length) return p
  for (const f of rows) {
    if (isGrade(f.field)) {
      // Do not combine a new scale, GPA type or class size with a different saved result.
      const main = groupedFields(f.field)[0]
      if (
        f.field !== main &&
        reviewed.some((s) => s.field === main && !s.unchanged) &&
        !rows.some((s) => s.field === main)
      )
        continue
      if (f.field === main)
        for (const key of groupedFields(f.field).slice(1)) {
          if (
            academic(key) &&
            !reviewed.some((s) => s.field === key && (s.unchanged || rows.includes(s)))
          ) {
            delete school[key]
            delete school.origins[key]
          }
        }
    }
    if (academic(f.field)) {
      school[f.field] = f.next
      school.origins[f.field] = doc.kind
    } else {
      result[f.field] = f.next
      if (f.field === 'projects') {
        result.experience = experiences(result)
        result.projects = tidyExperience(result).projects
      }
      result.origins[f.field] = doc.kind
    }
  }
  if (selected.includes('name') && p.signature === p.name) result.signature = result.name
  if (to === 'primary') return withPrimary(result, school)
  if (!school.school) return result
  if (to === 'new') others.push(school)
  else others[Number(to)] = school
  return { ...result, otherSchools: others }
}
