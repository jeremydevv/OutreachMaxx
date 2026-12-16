import { addressKey } from '../../src/renderer/src/spaces/contactIdentity'
import { learnContact } from '../../src/renderer/src/spaces/contactData'
import { terms } from '../../src/renderer/src/spaces/tokens'
import {
  archiveInactive,
  canApproveContact,
  localDateKey,
  lastOutgoing,
  restoreStage,
  classify,
  makeCriteria,
  newDraft,
  newSpace,
  noFilters,
  contactMatches
} from '../../src/renderer/src/spaces/model'
import type {
  Batch,
  Contact,
  Filters,
  Goal,
  Mode,
  Profile,
  Space,
  Stage,
  Workspace
} from '../../src/renderer/src/spaces/model'

// Test data uses reserved addresses.
const first = [
  'Maya',
  'Theo',
  'Sofia',
  'Ana',
  'James',
  'Mira',
  'Alex',
  'Nora',
  'Eli',
  'Lina',
  'Arjun',
  'Kai',
  'Elsie',
  'Riley',
  'Noah',
  'Hana',
  'Zoe',
  'Julian',
  'Evan',
  'Sasha',
  'Alma',
  'Oliver',
  'Rose',
  'Eden',
  'Avery',
  'Sam',
  'Hugo',
  'Ren',
  'Aria',
  'Claire',
  'Milo',
  'Ari'
]
const last = [
  'Chen',
  'Parker',
  'Patel',
  'Torres',
  'Park',
  'Hill',
  'Rivera',
  'Ellis',
  'Lin',
  'Okafor',
  'Rao',
  'Singh',
  'Tran',
  'Moreau',
  'Campbell',
  'Kim',
  'Hughes',
  'Flores',
  'Miller',
  'Alvarez',
  'Lewis',
  'Perry',
  'Stone',
  'Wong',
  'Garcia',
  'Adebayo',
  'Price',
  'Reed',
  'Adams',
  'Cole',
  'Yang',
  'Ross',
  'Davis',
  'Wilson',
  'Bennett',
  'Vega',
  'Jensen'
]
const universities = [
  'Alder University',
  'Westport College',
  'Northfield Institute',
  'Brookline University',
  'Franklin Medical School',
  'Ridgeview University',
  'Bellmont College',
  'Pinecrest University',
  'Cedar Institute',
  'Brighton University',
  'Foxhill College',
  'Lakeview University'
]
const employers = [
  'Relay Labs',
  'Arbor Systems',
  'Beacon Studio',
  'Fieldwork',
  'Cobalt Health',
  'Cladium',
  'Haven Analytics',
  'Northstar Works',
  'Parallel Data',
  'Linden Bio',
  'Wellspring',
  'Scalehouse'
]
const areas = [
  'Sleep and memory',
  'Learning and recall',
  'Adolescent sleep',
  'Neural development',
  'Circadian rhythm',
  'Cognitive neuroscience',
  'Memory consolidation',
  'Sleep quality',
  'Sensory processing',
  'Sleep and attention',
  'Adolescent development',
  'Memory and aging'
]
const specialties = [
  'Data science',
  'Applied machine learning',
  'Clinical analytics',
  'Research engineering',
  'Software engineering',
  'Data visualization',
  'Developer tools',
  'Product design',
  'Mobile engineering',
  'Product analytics',
  'Frontend engineering',
  'Data infrastructure'
]
const cities = [
  'Massachusetts',
  'California',
  'New York',
  'Massachusetts',
  'Florida',
  'Illinois',
  'New York',
  'California',
  'Texas',
  'Pennsylvania',
  'Florida',
  'Illinois'
]
export const sampleProfile: Profile = {
  name: 'Jordan Reed',
  school: 'Westbrook High School',
  start: '2024',
  end: '2028',
  courses: 'AP Biology, AP Statistics, Psychology',
  skills: 'Python, Data analysis, Scientific writing',
  origins: { courses: 'Transcript', skills: 'Résumé', school: 'Résumé', end: 'Transcript' },
  otherSchools: [
    {
      school: 'Northfield Community College',
      level: 'Undergraduate',
      program: 'Dual enrollment',
      start: '2026',
      courses: 'Introduction to Neuroscience'
    }
  ],
  level: 'High school',
  interests: 'Neuroscience, sleep, memory',
  projects: 'I built a Python tool to study how sleep duration affects recall.',
  signature: 'Jordan Reed'
}
export const defaultPreferences: Workspace['prefs'] = {
  chatgpt: true,
  accounts: ['Gmail', 'Outlook'],
  sender: 'Gmail',
  sorting: true,
  archiveDays: 10
}
export const sampleTargets = [
  ['Spring 2027 Research', 'Research', 'Sleep, memory, adolescent development'],
  ['Summer Internships', 'Internship', 'Data science, machine learning'],
  ['2028 Job Search', 'Job', 'Software engineering']
] as const

function fixture(space: Space, n: number): Contact {
  const research = space.goal === 'Research'
  const offset = space.goal === 'Internship' ? 15 : space.goal === 'Job' ? 27 : 0
  const m = n + offset
  const name = first[m % first.length] + ' ' + last[m % last.length]
  const email = name.toLowerCase().replace(' ', '.') + '@example.org'
  const org = (research ? universities : employers)[n % universities.length]
  const topics = space.topics
    .split(/[,;]+/)
    .map((t) => t.trim())
    .filter(Boolean)
  const standard = sampleTargets.some((t) => space.goal === t[1] && space.topics === t[2])
  const area = standard
    ? (research ? areas : specialties)[(n * 5 + Math.floor(n / 12)) % 12]
    : topics[n % topics.length] || space.topics
  const places = terms(space.location)
  const location = places[n % places.length] || space.location
  const region =
    location.toLowerCase() === 'united states'
      ? cities[(n + Math.floor(n / 12) * 5) % cities.length]
      : location
  const roles = terms(space.role)
  const role = (roles[n % roles.length] || 'Contact').replace(/ies$/, 'y').replace(/s$/, '')
  const score = n < 24 ? 98 - ((n * 5) % 17) : Math.floor(99 - (n - 24) / 5) - ((n * 7) % 16)
  const rationale =
    score < 85
      ? 'The ' +
        space.source.toLowerCase() +
        ' list ' +
        area.toLowerCase() +
        ', but the current opening is unclear.'
      : (research ? 'Studies ' : 'Works on ') +
        area.toLowerCase() +
        ' at ' +
        org +
        '. The listed role and location match your search.'
  return {
    id: email,
    batchId: '',
    name,
    org,
    email,
    role: role[0].toUpperCase() + role.slice(1),
    area,
    region,
    score,
    source: space.source,
    rationale,
    notes: '',
    tags: [],
    decision: 'Ready',
    messages: [],
    unread: false
  }
}

export function lookup(
  space: Space,
  spaces: Space[],
  filters: Filters,
  mode: Mode
): { matches: Contact[]; seen: number } {
  const keywords = terms(filters.keywords)
  const blocked = terms(filters.exclude || '')
  const places = terms(filters.region)
  const institutions = terms(filters.organization)
  const found = new Set(
    space.people.flatMap((p) => [
      addressKey(p),
      p.id.toLowerCase(),
      p.otherEmail?.trim().toLowerCase()
    ])
  )
  const otherPeople = new Set<string>()
  const run = { ...space, role: filters.roles || space.role }
  const sources = terms(filters.sources || space.source)
  const contacted = new Map<string, string>()
  for (const other of spaces)
    if (other.id !== space.id)
      for (const p of other.people) {
        const key = addressKey(p)
        otherPeople.add(key)
        if (p.messages.length) contacted.set(key, other.name)
      }
  const matches: Contact[] = []
  let seen = 0
  for (let i = 0; i < 156; i++) {
    const p = fixture({ ...run, source: sources[i % sources.length] || space.source }, i)
    const key = addressKey(p)
    if (
      p.score < filters.minScore ||
      blocked.some((term) => contactMatches(p, term)) ||
      (keywords.length > 0 &&
        !(filters.allTerms
          ? keywords.every((term) => contactMatches(p, term))
          : keywords.some((term) => contactMatches(p, term)))) ||
      (places.length > 0 &&
        !places.some((term) => p.region.toLowerCase().includes(term.toLowerCase()))) ||
      (institutions.length > 0 &&
        !institutions.some((term) => p.org.toLowerCase().includes(term.toLowerCase())))
    )
      continue
    if (found.has(key) || (filters.newOnly && otherPeople.has(key))) {
      seen++
      continue
    }
    found.add(key)
    p.previous = contacted.get(key)
    p.decision = classify(mode, p.score, p.previous)
    matches.push(p)
  }
  matches.sort((a, b) => b.score - a.score)
  if (!filters.perOrg) return { matches, seen }
  const counts = new Map<string, number>()
  const limited = matches.filter((p) => {
    const n = (counts.get(p.org) || 0) + 1
    counts.set(p.org, n)
    return n <= filters.perOrg!
  })
  return { matches: limited, seen }
}
export function sampleSpace(goal: Goal, index: number): Space {
  const [, , topics] = sampleTargets[index]
  const s = newSpace('sample-' + index, {
    ...makeCriteria(goal, index ? 'Undergraduate' : 'High school'),
    name: sampleTargets[index][0],
    topics
  })
  const sizes = [[9, 8, 7], [8, 6], [5]][index]
  const now = Date.now()
  const day = 86400000
  const account = index === 1 ? 'Outlook' : 'Gmail'
  const incoming = [
    [
      'Could we meet next Tuesday?',
      'I read your project summary and would like to hear more about the recall study. Could we meet next Tuesday at 3 pm?'
    ],
    [
      'Summer internship interview',
      'We’d like to invite you to a short interview with our data team. Can you share two times that work for you?'
    ],
    [
      'Your project summary',
      'Could you send a one-page summary of your project and let me know how many hours you have available?'
    ],
    [
      'Research placement offer',
      'We would like to offer you a place in the lab this spring. Please let us know by Friday if you can join.'
    ],
    ['Spring availability', 'Thanks for reaching out. We have filled our positions for this term.']
  ]
  const opportunities: Stage[][] = [
    [
      'Pending',
      'Email sent',
      'Pending',
      'Accepted',
      'Declined',
      'Email sent',
      'Archived',
      'Email sent',
      'Email sent',
      'Pending',
      'Email sent',
      'Email sent'
    ],
    ['Pending', 'Email sent', 'Email sent', 'Email sent', 'Archived', 'Email sent'],
    ['Email sent', 'Email sent']
  ]
  // Newest batch is first. Older contacts already have conversations.
  let start = 0
  sizes
    .slice()
    .reverse()
    .forEach((size, b) => {
      const seq = sizes.length - b
      const date = now - day * (seq === 1 ? 1 : seq === 2 ? 4 : 12)
      const batch: Batch = {
        id: 'batch-' + b,
        filters: {
          ...noFilters,
          keywords: seq === 2 ? (index === 1 ? 'Analytics' : 'Memory') : ''
        },
        mode: b === 1 ? 'Manual' : 'Assisted',
        name: seq === 2 ? 'Memory and learning' : s.topics,
        date,
        size
      }
      if (index === 1 && seq === 2) batch.name = 'Analytics internships'
      s.batches.unshift(batch)
      for (let i = 0; i < size; i++) {
        const n = start + i
        const p = fixture(s, n)
        p.batchId = batch.id
        const stage = opportunities[index][n]
        const d = newDraft(p, s, sampleProfile, account)
        if (stage) {
          p.stage = stage
          p.messages.push({ ...d, at: date + i * 230000, incoming: false })
          if (stage !== 'Email sent' && stage !== 'Archived') {
            const reply = incoming[index ? 1 : n === 9 ? 2 : n]
            const at = now - ([24, 52, 136, 2860, 3280][index ? 1 : n] ?? 2600) * 60000
            p.messages.push({
              at,
              subject: reply[0],
              body:
                'Hi Jordan,\n\n' +
                reply[1] +
                '\n\nBest,\n' +
                p.name +
                (n === 0
                  ? index
                    ? '\nTeam: Early Careers\nPhone: (617) 555-0128'
                    : '\nLab: Memory & Sleep Lab\nPhone: (617) 555-0142'
                  : ''),
              incoming: true,
              sender: account
            })
            Object.assign(p, learnContact(p, p.messages.at(-1)!.body, at))
            p.unread = n === 0 || (!index && n === 2)
            p.tags = [index ? 'Interview' : n === 0 ? 'Priority' : n === 3 ? 'Spring' : 'Research']
          } else if (n === 1) {
            p.followUp = localDateKey(new Date(now - 86400000))
          }
          if (stage === 'Archived') p.priorStage = 'Email sent'
        } else if (n < opportunities[index].length + (index === 0 ? 4 : 2)) {
          p.draft = d
        } else p.decision = n % 5 === 0 ? 'Skipped' : n % 3 === 0 ? 'Needs review' : 'Ready'
        s.people.push(p)
      }
      start += size
    })
  return s
}

export function sampleWorkspace(): Workspace {
  return archiveInactive(
    {
      profile: { ...sampleProfile },
      prefs: { ...defaultPreferences },
      spaces: sampleTargets.map(([, goal], idx) => sampleSpace(goal, idx))
    },
    Date.now()
  )
}

export const replyExamples = [
  'Question',
  'Interview',
  'Offer',
  'Decline',
  'Contact update'
] as const
type ReplyExample = (typeof replyExamples)[number]

/** The open outgoing thread, not a sender lookup, establishes the Space and account. */
export function sampleReply(
  person: Contact,
  kind: ReplyExample,
  goal: Goal,
  workspace: Workspace,
  at: number
): Contact {
  const sent = lastOutgoing(person)
  if (!sent) return person
  const role =
    goal === 'Research'
      ? 'a place in the lab'
      : goal === 'Internship'
        ? 'an internship'
        : 'a role on our team'
  const bodies: Record<ReplyExample, string> = {
    Question:
      'Thanks for reaching out. Could you send a short summary of your most recent project?',
    Interview:
      'We’d like to invite you to a short interview. Would Thursday afternoon work for you?',
    Offer: 'We’re pleased to offer you ' + role + '. Could you confirm by Friday?',
    'Contact update':
      'I’ve included my new contact details below. Feel free to reach me at my office.',
    Decline: 'Thanks for your interest. We’ve filled all available positions for this term.'
  }
  const suggested = kind === 'Offer' ? 'Accepted' : kind === 'Decline' ? 'Declined' : 'Pending'
  const active = person.stage === 'Archived' ? restoreStage(person) : person.stage
  const stage =
    kind === 'Contact update' || person.manual || !workspace.prefs.sorting ? active : suggested
  const pendingDecision =
    workspace.prefs.revealDecisions !== false &&
    workspace.prefs.sorting &&
    !person.manual &&
    (suggested === 'Accepted' || suggested === 'Declined')
      ? suggested
      : undefined
  const tags =
    workspace.prefs.sorting && kind === 'Interview' && !person.tags.includes('Interview')
      ? [...person.tags, 'Interview']
      : person.tags
  const body =
    'Hi ' +
    workspace.profile.name.split(' ')[0] +
    ',\n\n' +
    bodies[kind] +
    '\n\nBest,\n' +
    person.name +
    (kind === 'Contact update'
      ? '\nRole: ' +
        (goal === 'Research' ? 'Lab director' : 'Program lead') +
        '\nTeam: ' +
        (goal === 'Research' ? 'Cognitive Science Lab' : 'Talent and Operations') +
        '\nPhone: (617) 555-0135\nWeb: https://example.org/contact'
      : kind === 'Interview'
        ? '\nPhone: (617) 555-0163'
        : '')
  return {
    ...learnContact(person, body, at),
    stage: pendingDecision ? 'Pending' : stage,
    pendingDecision,
    tags,
    unread: true,
    priorStage: undefined,
    keepActive: undefined,
    followUp: undefined,
    messages: [
      ...person.messages,
      {
        body,
        subject: 'Re: ' + sent.subject.replace(/^Re:\s*/i, ''),
        at,
        incoming: true,
        sender: sent.sender
      }
    ]
  }
}

export function deliverPreview(p: Contact, at: number): Contact {
  if (!p.draft || (!p.messages.length && !canApproveContact(p))) return p
  return {
    ...p,
    messages: [...p.messages, { ...p.draft, at, incoming: false }],
    draft: undefined,
    unread: false,
    stage: p.stage === 'Archived' ? restoreStage(p) : p.stage || 'Email sent',
    priorStage: undefined,
    keepActive: undefined,
    followUp: undefined
  }
}
