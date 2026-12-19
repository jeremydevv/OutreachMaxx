import { readFileSync } from 'node:fs'
import { publishState } from './publish-state.mjs'
const path = process.env.OUTREACH_TEST_STATE!
function state(): Record<string, unknown> {
  return JSON.parse(readFileSync(path, 'utf8'))
}
export async function credential(
  store: { get: (k: string, id: string) => unknown },
  a: { id: string }
): Promise<unknown> {
  return store.get('secrets', a.id)
}
export class SubmissionError extends Error {
  constructor(
    message: string,
    readonly uncertain: boolean
  ) {
    super(message)
  }
}
export async function submitMail(
  _store: unknown,
  a: { id: string; email: string },
  d: Record<string, unknown>
): Promise<string> {
  const s = state()
  const sends = (s.sends ?? []) as unknown[]
  sends.push({ account: a, draft: d })
  publishState(path, { ...s, sends })
  // Interrupted-send coverage pauses after acceptance and before a receipt.
  if (s.holdSubmission) await new Promise<void>(() => {})
  if (s.unconfirmed) throw new SubmissionError('No receipt.', true)
  return 'fixture-accepted'
}
async function* syncFixture(
  _secret: unknown,
  a: { id: string; email: string }
): AsyncGenerator<unknown> {
  const s = state()
  const messages = [] as unknown[]
  const sent = (s.sends ?? []) as {
    account: { id: string; email: string }
    draft: { id: string; to: string }
  }[]
  const pending = sent.at(-1)
  if (s.checkSent && pending && pending.account.id === a.id) {
    messages.push({
      id: 'fixture-outbound-' + pending.draft.id,
      accountId: a.id,
      providerId: 'fixture-recovered-' + pending.draft.id,
      messageId: '<' + pending.draft.id + '@outreachmaxx.local>',
      draftId: pending.draft.id,
      from: a.email,
      to: [pending.draft.to],
      subject: 'Recovered fixture',
      body: 'Fixture only',
      at: new Date().toISOString(),
      direction: 'outbound',
      references: [],
      automatic: false,
      attachmentNames: []
    })
  }
  if (s.replyBody && sent[0] && a.id === sent[0].account.id) {
    messages.push({
      id: 'fixture-reply-' + String(s.replyNumber ?? 1),
      accountId: a.id,
      providerId: 'fixture-provider-' + String(s.replyNumber ?? 1),
      messageId: '<reply-' + String(s.replyNumber ?? 1) + '@fixture>',
      from: sent[0].draft.to,
      to: [a.email],
      subject: 'Re: Research test',
      body: s.replyBody,
      at: new Date().toISOString(),
      direction: 'inbound',
      inReplyTo: `<${sent[0].draft.id}@outreachmaxx.local>`,
      references: [`<${sent[0].draft.id}@outreachmaxx.local>`],
      automatic: false,
      attachmentNames: []
    })
  }
  yield { messages, folder: 'INBOX', checkpoint: { uid: 1 } }
}
export const syncOutlook = syncFixture
export const syncGmail = syncFixture

export class ProviderSyncError extends Error {
  retryAt?: number
}
