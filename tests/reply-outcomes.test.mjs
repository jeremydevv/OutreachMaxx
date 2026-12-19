import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const { outputFiles } = await build({
  entryPoints: ['src/renderer/src/spaces/connected.ts'],
  platform: 'node',
  format: 'esm',
  bundle: true,
  write: false,
  define: { 'import.meta.env.MODE': '"unit"' }
})
const { reconcile } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
)
// Synthetic, rule-focused examples. Both reveal modes and a second mail sync
// must agree. No model receives inbox messages in this classification path.
const cases = [
  ['written offer', 'We are pleased to offer you a summer internship.', 'Accepted'],
  ['filled role', 'Thank you for applying. The position has been filled.', 'Declined'],
  ['acceptance', 'You have been accepted into our research program.', 'Accepted'],
  ['no students', 'Sorry, I am not taking on new students this semester.', 'Declined'],
  ['interview', 'We would like to invite you for an interview.'],
  ['conditional', 'If we get funding, we would like to offer you a position.'],
  ['automatic', 'We are pleased to offer you an internship.', null, true],
  ['quotation', 'Could you confirm the timing?\nOn Monday, Jo wrote:\nWe offer you a position.'],
  ['meeting', 'We would like you to join our lab meeting on Friday to learn about the project.'],
  ['team call', "We'd love for you to join our team call to discuss the application process."],
  [
    'scheduling',
    'We cannot offer you an interview on Tuesday. Would Thursday afternoon work instead?'
  ],
  ['ancillary', 'We cannot offer you travel reimbursement. Could we meet by video?'],
  ['offer of advice', 'I am happy to offer you advice on the internship application.'],
  [
    'conditional across sentences',
    'The grant has not been approved. If funding comes through, we will decide next month.'
  ],
  ['quoted decline', 'Thanks for the update.\n> The position has been filled.'],
  [
    'alternative date',
    "I can't offer you a morning slot, but we have space at 3 pm. Does that work?"
  ],
  [
    'position',
    'I am delighted to offer you the part-time research assistant position.',
    'Accepted'
  ],
  ['lab admission', 'You have been accepted into my lab.', 'Accepted'],
  ['full role', 'We are happy to offer you a full-time engineering role.', 'Accepted'],
  ['lab role', 'We would love for you to join our lab as an intern.', 'Accepted'],
  ['fellowship', 'We are pleased to offer you a paid summer fellowship.', 'Accepted'],
  ['decline', 'We cannot offer you this research placement.', 'Declined'],
  ['other applicant', 'We have decided to move forward with another candidate.', 'Declined'],
  ['filled', 'The role has been filled.', 'Declined'],
  ['not open', 'I am not accepting new interns this spring.', 'Declined'],
  ['reimbursement', 'I cannot offer you support for the internship.'],
  ['steps', 'I will not be able to move forward with your schedule change.'],
  ['appointment', 'We are pleased to offer you a job interview.'],
  ['call for applicants', 'We offer you a chance to apply for the position.'],
  ['contingent', 'We would like to offer you the job, subject to approval.'],
  ['meeting invite', 'We would love for you to join our team for a meeting.'],
  ['orientation', 'We would like you to join our research group orientation.'],
  ['uncertain', 'If budget cuts continue we will not be able to offer you a position.'],
  ['conflicting', 'We cannot offer you a paid position, but we can offer you a summer internship.'],
  ['advice only', 'We offer you guidance on your fellowship application.'],
  ['prior thread', 'Thank you.\nFrom: Example\nWe cannot offer you a job.'],
  ['no response', 'Out of office. The role has been filled.'],
  ['interview timing', 'We are unable to schedule your interview this week.'],
  ['project role', 'You might be a good match for a research role.'],
  ['alternative', 'We cannot offer you the time slot for a job interview.']
]
for (const [tag, body, expected, automatic] of cases)
  test('reply outcome: ' + tag, () => {
    const data = {
      profile: {},
      prefs: { sorting: true, revealDecisions: true },
      spaces: [{ id: 's', people: [] }]
    }
    const mail = {
      accounts: [{ email: 'sender@example.test', provider: 'gmail', id: 'a' }],
      defaultId: 'a',
      deliveries: [],
      projects: [],
      contacts: [
        {
          id: 'c',
          projectId: 's',
          name: 'Pat Example',
          email: 'pat@example.test',
          institution: 'Example University',
          sourceUrl: 'https://example.test',
          verified: true
        }
      ],
      threads: [{ id: 'th', candidateId: 'c', projectId: 's', stage: 'Awaiting reply' }],
      messages: [
        {
          id: 'm1',
          opportunityId: 'th',
          subject: 'Research',
          body: 'Inquiry',
          at: '2026-10-01T00:00:00Z',
          direction: 'outbound',
          accountId: 'a'
        },
        {
          id: 'm2',
          opportunityId: 'th',
          subject: 'Re: Research',
          body,
          at: '2026-10-02T00:00:00Z',
          direction: 'inbound',
          accountId: 'a',
          automatic: !!automatic
        }
      ]
    }
    const original = reconcile(data, mail)
    const person = original.spaces[0].people[0]
    const again = reconcile(original, mail).spaces[0].people[0]
    assert.equal(again.pendingDecision, person.pendingDecision)
    assert.equal(again.messages.length, 2)
    const direct = reconcile({ ...data, prefs: { sorting: true, revealDecisions: false } }, mail)
      .spaces[0].people[0]
    if (person.pendingDecision) assert.equal(direct.stage, person.pendingDecision)
    assert.equal(person.pendingDecision ?? null, expected ?? null)
    if (!expected) assert(!['Accepted', 'Declined'].includes(direct.stage))
  })
