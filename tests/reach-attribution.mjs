import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import validation from './fixtures/reach-validation.mjs'
import { setupReach, water } from './reach-support.mjs'

// Labels describe whether an automatic approval is justified by the visible
// person record. All pages are synthetic. Every candidate has the same topic.
const name = 'Jordan Reed'
const org = 'Example University'
const clean =
  '<article><h1>Jordan Reed, Professor</h1><p>Example University · Water quality</p><a href="mailto:jreed@example.edu">Email</a></article>'
const cases = []
function add(label, expected, html = clean, who = name) {
  cases.push({ label, expected, html, who })
}
add('one card', true)
add('full address', true, clean.replace('jreed@', 'jordan.reed@'))
add('numbered address', true, clean.replace('jreed@', 'jreed314@'))
add('suffix initial', true, clean.replace('jreed@', 'reedj@'))
add('plain text', true, clean.replace(/<a\s.*?<\/a>/, 'jreed@example.edu'))
add(
  'valid accented',
  true,
  clean.replace(name, 'Amélie Müller').replace('jreed@', 'amueller@'),
  'Amélie Müller'
)
add(
  'middle initial',
  true,
  clean.replace(name, 'Jordan T. Reed').replace('jreed@', 'jordan.t.reed@'),
  'Jordan T. Reed'
)
add(
  'hyphenated family',
  true,
  clean.replace(name, 'Jordan Reed-Smith').replace('jreed@', 'jordan.reed-smith@'),
  'Jordan Reed-Smith'
)
add('roster split', true, clean + clean.replace(name, 'Leslie Hall').replace('jreed@', 'lhall@'))
add('unrelated footer', true, clean + '<footer>info@example.edu</footer>')
add('html entities', true, clean.replace('jreed@', 'jreed&#64;'))
add(
  'biography separate title',
  true,
  clean.replace(
    '<h1>Jordan Reed, Professor</h1>',
    '<h1>Jordan Reed</h1><p itemprop="jobTitle">Professor</p>'
  )
)
for (const [key, value] of [
  ['incorrect person', 'other.reed'],
  ['substring', 'freedom'],
  ['surname only', 'reed'],
  ['arbitrary label', 'staff-reed'],
  ['shared alias', 'office.reed'],
  ['generic', 'admin'],
  ['support alias', 'help'],
  ['different initial', 'greed'],
  ['shared mail', 'lab.reed']
])
  add(key, false, clean.replace('jreed@', value + '@'))
for (const [key, role] of [
  ['emeritus', 'Professor Emeritus'],
  ['alumni', 'Former professor'],
  ['not a professor', 'Not a professor'],
  ['assistant', 'Assistant to the Professor'],
  ['retired', 'Retired Professor'],
  ['memorial', 'Professor in memoriam'],
  ['no role', 'Postdoctoral fellow'],
  ['past', 'Professor (2010–2016)'],
  ['title byline', 'Student of Professor Kim'],
  ['guest', 'Visiting scholar, host Professor Hall'],
  ['former indirect', 'Previously a professor']
])
  add(key, false, clean.replace('Professor', role))
add('email next person', false, clean.replace('<a ', '</article><article><h2>Alex Hill</h2><a '))
add('hidden address', false, clean.replace('<a ', '<a hidden '))
add('css hidden address', false, clean.replace('<a ', '<a style="display:none" '))
add('wrong organization', false, clean.replace(org, 'Another College'))
add('personal address', false, clean.replace('@example.edu', '@personal.org'))
add('two mailboxes', false, clean.replace('</article>', 'office@example.edu</article>'))
add('surname and shared initial', false, clean.replace('<a ', '<h2>Joseph Reed</h2><a '))
add('absent source name', false, clean.replace(name, 'Jordan Rowe'))
add('page-wide co-occurrence', false, clean.replace('<h1>', '<p>').replace('</h1>', '</p>'))
add('assistant signature', false, clean.replace('<a ', '<p>Contact assistant Joseph Reed</p><a '))

async function previous(scratch, samples) {
  const file = join(scratch, 'previous.mjs')
  await build({
    stdin: {
      resolveDir: process.cwd(),
      contents:
        "export {fetchFacultyEvidence} from './src/main/faculty-directory';export {requestFields,evidenceRows} from './scripts/spaces-discovery.mjs'"
    },
    platform: 'node',
    bundle: true,
    format: 'esm',
    outfile: file,
    plugins: [
      {
        name: 'isolated-records',
        setup(b) {
          b.onResolve({ filter: /\/(research|directories)$/ }, (args) => ({
            path: args.path,
            namespace: 'fixtures'
          }))
          b.onLoad({ filter: /.*/, namespace: 'fixtures' }, () => ({
            contents:
              "export async function readUniversityPage(){return globalThis.__reachHTML};export async function directoryJson(){return {'researcher-urls':{'researcher-url':[{url:{value:'https://faculty.example.edu/people/reed'}}]}}};export async function searchDirectories(){throw Error('offline')}"
          }))
        }
      }
    ]
  })
  const { requestFields, fetchFacultyEvidence, evidenceRows } = await import(
    pathToFileURL(file).href
  )
  const filters = requestFields({ ...water, locations: 'United States', institution: org })
  const accepted = []
  try {
    for (const item of samples) {
      globalThis.__reachHTML = item.html
      const records = await fetchFacultyEvidence({
        people: [
          { name: item.who, institution: org, orcid: 'https://orcid.org/0000-0000-0000-0001' }
        ],
        providers: [],
        institutions: []
      })
      accepted.push(evidenceRows(records, filters).some((r) => r.score >= 85))
    }
  } finally {
    delete globalThis.__reachHTML
  }
  return accepted
}

function tally(accepted, samples) {
  const scores = { trueReady: 0, falseReady: 0, withheldValid: 0, withheldInvalid: 0 }
  for (const [i, good] of accepted.entries()) {
    const label = samples[i].expected
    scores[
      good ? (label ? 'trueReady' : 'falseReady') : label ? 'withheldValid' : 'withheldInvalid'
    ]++
  }
  return scores
}
export async function attribution() {
  const { scratch, runtime, cleanup } = await setupReach(false)
  try {
    const samples = [...cases, ...validation]
    const old = await previous(scratch, samples)
    const input =
      samples
        .map((c) =>
          JSON.stringify({
            name: c.who,
            org,
            html: c.html,
            host: 'faculty.example.edu',
            kind: 'profile',
            roles: ['Professor']
          })
        )
        .join('\n') + '\n'
    const exe = join(
      runtime.directory,
      process.platform === 'win32' ? 'reach-evidence.exe' : 'reach-evidence'
    )
    const rows = execFileSync(exe, [], { input, encoding: 'utf8', timeout: 8000 })
      .trim()
      .split('\n')
      .map((s) => JSON.parse(s))
    if (rows.length !== samples.length) throw Error('Missing quality cases')
    const accepted = rows.map(
      (data) => data.rows.length === 1 && data.rows[0].roleConfirmed && data.rows[0].emailConfirmed
    )
    const report = {
      development: {
        cases: cases.length,
        previous: tally(old.slice(0, cases.length), cases),
        native: tally(accepted.slice(0, cases.length), cases)
      },
      validation: {
        cases: validation.length,
        previous: tally(old.slice(cases.length), validation),
        native: tally(accepted.slice(cases.length), validation)
      }
    }
    console.log('Attribution', report)
    const issues = samples.filter((c, i) => c.expected !== accepted[i]).map((c) => c.label)
    if (issues.length) throw Error('Review incorrect attribution decisions on ' + issues.join(', '))
    return report
  } finally {
    await cleanup()
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await attribution()
