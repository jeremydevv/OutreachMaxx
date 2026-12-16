export const keyOf = (v: string): string => v.trim().replace(/\s+/g, ' ').toLowerCase()

export function uniqueTerms(values: string[]): string[] {
  const seen = new Set<string>()
  return values
    .map((v) => v.trim().replace(/\s+/g, ' '))
    .filter((v) => {
      const key = keyOf(v)
      if (!key || seen.has(key)) return false
      seen.add(key)
      return true
    })
}
export const terms = (text: string): string[] => uniqueTerms(text.split(/[,;\t\r\n]+/))
export const interests = [
  'Neuroscience',
  'Sleep',
  'Memory',
  'Adolescent development',
  'Cognitive science',
  'Psychology',
  'Biology',
  'Public health',
  'Data science',
  'Machine learning',
  'Software engineering',
  'Human-computer interaction',
  'Robotics',
  'Environmental science',
  'Engineering',
  'Design',
  'Business',
  'Economics',
  'Education',
  'Chemistry',
  'Physics'
]
export const skills = [
  'Python',
  'Data analysis',
  'Statistics',
  'Research design',
  'R',
  'SQL',
  'JavaScript',
  'React',
  'Excel',
  'Scientific writing',
  'Data visualization',
  'Microscopy',
  'Public speaking',
  'Java',
  'C++',
  'Project management',
  'Figma'
]
export function tagSuggestions(people: { tags: string[] }[]): string[] {
  return uniqueTerms([
    ...people.flatMap((p) => p.tags),
    'Priority',
    'Interview',
    'Follow up',
    'Referral',
    'Mentor',
    'Summer',
    'Research'
  ])
}
