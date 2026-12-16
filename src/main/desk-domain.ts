import { createHash, randomUUID } from 'node:crypto'
import type { DeskState, MailDraft, MailMessage, Opportunity, Stage } from '../preload/desk'
export const stages: Stage[] = [
  'Awaiting reply',
  'In progress',
  'Accepted',
  'Completed',
  'Rejection'
]
export function draftFingerprint(draft: MailDraft, from: string): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        id: draft.id,
        revision: draft.revision,
        from,
        to: draft.to,
        subject: draft.subject,
        body: draft.body,
        attachments: draft.attachments,
        accountId: draft.accountId,
        inReplyTo: draft.inReplyTo,
        references: draft.references
      })
    )
    .digest('hex')
}
export function matchingOpportunity(state: DeskState, m: MailMessage): Opportunity | undefined {
  const refs = new Set([...m.references, m.inReplyTo].filter(Boolean))
  const threadMatches = state.messages
    .filter((x) => x.accountId === m.accountId && refs.has(x.messageId) && x.opportunityId)
    .map((x) => x.opportunityId!)
  const draftMatches = state.drafts
    .filter(
      (x) =>
        x.accountId === m.accountId && refs.has(`<${x.id}@outreachmaxx.local>`) && x.opportunityId
    )
    .map((x) => x.opportunityId!)
  const ids = [...new Set([...threadMatches, ...draftMatches])]
  if (ids.length === 1)
    return state.opportunities.find((x) => x.id === ids[0] && x.accountId === m.accountId)
  // Never guess from a shared subject or correspondent: one person can have multiple opportunities.
  return undefined
}
export function applyStage(
  state: DeskState,
  op: Opportunity,
  stage: Stage,
  origin: 'manual' | 'automatic' | 'undo',
  reason: string,
  message?: MailMessage
): void {
  if (!stages.includes(stage)) throw new Error('Choose a valid relationship stage.')
  state.history.push({
    id: randomUUID(),
    opportunityId: op.id,
    before: op.stage,
    after: stage,
    origin,
    reason,
    at: new Date().toISOString(),
    version: 'outreach-classifier-v1',
    messageId: message?.id,
    excerpt: message?.body.slice(0, 400)
  })
  op.stage = stage
  if (origin !== 'automatic') op.automatic = false
  op.needsReview = undefined
  if (['Rejection', 'Completed'].includes(stage)) {
    op.followUpAt = undefined
    op.followUpKind = undefined
  }
}
export function ingest(state: DeskState, m: MailMessage): boolean {
  if (
    state.messages.some(
      (x) =>
        x.accountId === m.accountId &&
        (x.providerId === m.providerId || (m.messageId && x.messageId === m.messageId))
    )
  )
    return false
  const op = matchingOpportunity(state, m)
  m.opportunityId = op?.id
  state.messages.push(m)
  if (op && m.direction === 'inbound' && !m.automatic) {
    stopNoResponseReminder(op)
    op.archivedAt = undefined
    op.needsReview = 'New reply to review'
  }
  return true
}
export function stopNoResponseReminder(op: Opportunity): void {
  // Older stored reminders have no kind and were created as no-response defaults.
  if (op.followUpKind !== 'manual') {
    op.followUpAt = undefined
    op.followUpKind = undefined
  }
}
export function recoverDrafts(state: DeskState): boolean {
  let changed = false
  for (const d of state.drafts)
    if (d.status === 'sending') {
      d.status = 'unknown'
      d.error = 'The app closed before send status was recorded. Sync Sent mail before retrying.'
      changed = true
    }
  return changed
}
