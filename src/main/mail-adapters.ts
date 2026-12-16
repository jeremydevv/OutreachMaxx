import MailComposer from 'nodemailer/lib/mail-composer'
import { simpleParser } from 'mailparser'
import { randomUUID } from 'node:crypto'
import type { Account, MailDraft, MailMessage } from '../preload/desk'
import { refreshSession, type Saved } from './email-service'
import type { DeskStore } from './desk-store'
import { emailAddress } from './outreach-domain'

export type MailSecret = { kind: 'oauth'; session: Saved }
export type Checkpoint = { cursor?: string; uid?: number; validity?: string }
export interface MailBatch {
  messages: MailMessage[]
  checkpoint: Checkpoint
  folder: string
}
export class SubmissionError extends Error {
  constructor(
    message: string,
    readonly uncertain: boolean
  ) {
    super(message)
  }
}
export async function credential(store: DeskStore, account: Account): Promise<MailSecret> {
  const secret = store.get<MailSecret>('secrets', account.id)
  if (
    !['gmail', 'outlook'].includes(account.provider) ||
    !secret ||
    secret.kind !== 'oauth' ||
    !secret.session ||
    secret.session.provider !== account.provider ||
    secret.session.email !== account.email
  )
    throw new Error(
      'Connect a Gmail or Outlook account using OAuth. Password-based mail is no longer supported.'
    )
  secret.session = await refreshSession(secret.session)
  store.put('secrets', account.id, secret)

  return secret
}
export async function mimeForDraft(
  store: DeskStore,
  account: Account,
  d: MailDraft
): Promise<Buffer> {
  const attachments = d.attachments.map((a) => {
    const content = store.get<{ data: string }>('attachments', a.id)
    if (!content) throw new Error('An attachment is unavailable. Attach it again and review.')
    return { filename: a.name, content: Buffer.from(content.data, 'base64') }
  })
  return new MailComposer({
    from: account.email,
    to: d.to,
    subject: d.subject,
    text: d.body,
    messageId: `<${d.id}@outreachmaxx.local>`,
    inReplyTo: d.inReplyTo,
    references: d.references,
    attachments,
    headers: { 'X-OutreachMaxx-ID': d.id }
  })
    .compile()
    .build()
}
export async function submitMail(
  store: DeskStore,
  account: Account,
  d: MailDraft
): Promise<string> {
  // Failures before transport begins are definite and may safely return to a reviewed draft.
  let secret: MailSecret
  let mime: Buffer
  try {
    secret = await credential(store, account)
    mime = await mimeForDraft(store, account, d)
  } catch {
    throw new SubmissionError(
      'Reconnect the account or repair the attachments; nothing was submitted.',
      false
    )
  }
  const google = account.provider === 'gmail'
  let r: Response
  try {
    r = await fetch(
      google
        ? 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send'
        : 'https://graph.microsoft.com/v1.0/me/sendMail',
      {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
        headers: {
          Authorization: `Bearer ${secret.session.accessToken}`,
          'Content-Type': google ? 'application/json' : 'text/plain'
        },
        body: google ? JSON.stringify({ raw: mime.toString('base64url') }) : mime.toString('base64')
      }
    )
  } catch {
    throw new SubmissionError('Submission was interrupted. Sync Sent mail before retrying.', true)
  }
  if (!r.ok)
    throw new SubmissionError(
      'The provider did not accept the message.',
      r.status >= 500 || r.status === 408
    )
  if (!google) {
    if (r.status !== 202) throw new SubmissionError('Unexpected Outlook response.', true)
    return `accepted:${d.id}`
  }
  try {
    const data = await r.json()
    if (typeof data.id !== 'string') throw Error()
    return data.id
  } catch {
    throw new SubmissionError('Provider receipt was interrupted.', true)
  }
}
function related(from: string, to: string[], contacts: Set<string>): boolean {
  return contacts.has(from) || to.some((x) => contacts.has(x))
}
async function fromMime(raw: Buffer, account: Account, providerId: string): Promise<MailMessage> {
  const p = await simpleParser(raw, {
    skipHtmlToText: false,
    skipTextToHtml: true,
    skipImageLinks: true
  })
  const from = p.from?.value[0]?.address?.toLowerCase() ?? ''
  const to = (Array.isArray(p.to) ? p.to : [p.to]).flatMap(
    (x) => x?.value.map((v) => v.address?.toLowerCase() ?? '') ?? []
  )
  const auto =
    String(p.headers.get('auto-submitted') ?? 'no') !== 'no' ||
    /^(auto(?:matic)? reply|out of office|automatic response)/i.test(p.subject ?? '')
  const headers = p.headers.get('x-outreachmaxx-id')
  return {
    id: randomUUID(),
    accountId: account.id,
    providerId,
    messageId: p.messageId ?? '',
    from,
    to,
    subject: p.subject ?? '',
    body: (p.text ?? '').slice(0, 100000),
    at: (p.date ?? new Date()).toISOString(),
    direction: from === account.email ? 'outbound' : 'inbound',
    inReplyTo: p.inReplyTo,
    references: Array.isArray(p.references) ? p.references : p.references ? [p.references] : [],
    automatic: auto,
    attachmentNames: p.attachments.map((a) => a.filename ?? 'Attachment'),
    draftId: typeof headers === 'string' ? headers : undefined
  }
}
export function trustedGraphUrl(value: string): string {
  const u = new URL(value)
  if (
    u.origin !== 'https://graph.microsoft.com' ||
    !u.pathname.startsWith('/v1.0/') ||
    u.username ||
    u.password
  )
    throw new Error('Invalid Microsoft sync link.')
  return u.href
}
export class ProviderSyncError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAt?: number
  ) {
    super(message)
  }
}
async function providerJson(url: string, token: string): Promise<Record<string, unknown>> {
  const r = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Prefer: 'outlook.body-content-type="text"' },
    redirect: 'error',
    signal: AbortSignal.timeout(30000)
  })
  if (!r.ok) {
    let googleQuota = false
    if (r.status === 403 && new URL(url).hostname === 'gmail.googleapis.com') {
      const details = (await r.json().catch(() => ({}))) as {
        error?: { errors?: { reason?: string }[] }
      }
      googleQuota =
        details.error?.errors?.some((e) =>
          [
            'rateLimitExceeded',
            'userRateLimitExceeded',
            'quotaExceeded',
            'dailyLimitExceeded'
          ].includes(e.reason ?? '')
        ) ?? false
    }
    const throttled = r.status === 429 || r.status === 503 || googleQuota
    const retry = r.headers.get('retry-after')
    const delay =
      retry && /^\d+$/.test(retry)
        ? Number(retry) * 1000
        : retry
          ? Date.parse(retry) - Date.now()
          : 120000
    throw new ProviderSyncError(
      throttled
        ? 'Email provider is busy. Sync will retry after its requested delay.'
        : r.status === 401 || r.status === 403
          ? 'Reconnect this account to grant inbox access.'
          : 'Mail sync was interrupted. Your checkpoint is preserved.',
      r.status,
      throttled ? Date.now() + Math.max(1000, Number.isFinite(delay) ? delay : 120000) : undefined
    )
  }
  // Bound provider pages before parsing; remote mail content must not exhaust application memory.
  const reader = r.body?.getReader()
  if (!reader) throw new Error('The email provider returned an empty response.')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > 16 * 1024 * 1024)
        throw new Error('The email page is too large. Open large messages in your mailbox.')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
}
export async function* syncOutlook(
  session: Saved,
  account: Account,
  contacts: Set<string>,
  checkpoints: Record<string, Checkpoint>
): AsyncGenerator<MailBatch> {
  for (const folder of ['inbox', 'sentitems']) {
    const initialUrl = `https://graph.microsoft.com/v1.0/me/mailFolders/${folder}/messages/delta?$select=id,internetMessageId,subject,body,from,toRecipients,receivedDateTime,sentDateTime,internetMessageHeaders,hasAttachments&$top=50&$filter=receivedDateTime%20ge%20${new Date(Date.now() - 30 * 86400000).toISOString()}`
    let url = checkpoints[folder]?.cursor ?? initialUrl
    let reset = false
    for (let page = 0; url && page < 100; page++) {
      let data: Record<string, unknown>
      try {
        data = await providerJson(trustedGraphUrl(url), session.accessToken)
      } catch (error) {
        if (error instanceof ProviderSyncError && error.status === 410 && !reset) {
          reset = true
          url = initialUrl
          continue
        }
        throw error
      }
      const messages: MailMessage[] = []
      for (const raw of (Array.isArray(data.value) ? data.value : []) as Record<
        string,
        unknown
      >[]) {
        if (raw['@removed']) continue
        const from = String(
          (raw.from as { emailAddress?: { address?: string } })?.emailAddress?.address ?? ''
        ).toLowerCase()
        const to = ((raw.toRecipients ?? []) as { emailAddress: { address: string } }[]).map((x) =>
          x.emailAddress.address.toLowerCase()
        )
        if (!related(from, to, contacts)) continue
        const headers = new Map(
          ((raw.internetMessageHeaders ?? []) as { name: string; value: string }[]).map((h) => [
            h.name.toLowerCase(),
            h.value
          ])
        )
        const subject = String(raw.subject ?? '')
        messages.push({
          id: randomUUID(),
          accountId: account.id,
          providerId: String(raw.id),
          messageId: String(raw.internetMessageId ?? ''),
          from,
          to,
          subject,
          body: String((raw.body as { content?: string })?.content ?? '').slice(0, 100000),
          at: String(raw.sentDateTime ?? raw.receivedDateTime ?? new Date().toISOString()),
          direction: from === account.email ? 'outbound' : 'inbound',
          inReplyTo: headers.get('in-reply-to'),
          references: headers.get('references')?.match(/<[^>]+>/g) ?? [],
          draftId: headers.get('x-outreachmaxx-id'),
          automatic:
            (headers.get('auto-submitted') ?? 'no') !== 'no' ||
            /^(automatic reply|out of office)/i.test(subject),
          attachmentNames: raw.hasAttachments ? ['Attachments available in your mailbox'] : []
        })
      }
      const next = data['@odata.nextLink']
      const delta = data['@odata.deltaLink']
      if (typeof next !== 'string' && typeof delta !== 'string')
        throw new Error('Microsoft did not return a resumable sync checkpoint.')
      yield { messages, folder, checkpoint: { cursor: trustedGraphUrl(String(next ?? delta)) } }
      url = typeof next === 'string' ? next : ''
    }
  }
}
export async function* syncGmail(
  session: Saved,
  account: Account,
  contacts: Set<string>,
  savedProviderIds: ReadonlySet<string> = new Set()
): AsyncGenerator<MailBatch> {
  // Preserve existing Gmail support; bounded overlapping queries are deduplicated by account/message ID.
  const contactList = [...contacts].slice(0, 100)
  if (!contactList.length) return
  // Normal correspondents match either direction. A self-addressed contact
  // must match both From and To, rather than all incoming/outgoing owner mail.
  const terms = contactList.map((x) => {
    const address = emailAddress(x)
    return x === account.email
      ? `(from:${address} to:${address})`
      : `(from:${address} OR to:${address})`
  })
  const q = `newer_than:30d (${terms.join(' OR ')})`
  let pageToken = ''
  for (let page = 0; page < 20; page++) {
    const u = new URL('https://gmail.googleapis.com/gmail/v1/users/me/messages')
    u.searchParams.set('q', q)
    u.searchParams.set('maxResults', '50')
    if (pageToken) u.searchParams.set('pageToken', pageToken)
    const data = await providerJson(u.href, session.accessToken)
    const messages: MailMessage[] = []
    try {
      for (const m of (data.messages ?? []) as { id: string }[]) {
        if (savedProviderIds.has(m.id)) continue
        const item = await providerJson(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(m.id)}?format=raw`,
          session.accessToken
        )
        if (typeof item.raw === 'string')
          messages.push(await fromMime(Buffer.from(item.raw, 'base64url'), account, m.id))
        if (messages.length >= 5)
          yield { messages: messages.splice(0), folder: 'all', checkpoint: {} }
      }
    } catch (error) {
      // The service durably saves each yielded batch before asking for more.
      // Keep successful reads when a later provider request is throttled.
      if (messages.length) yield { messages: messages.splice(0), folder: 'all', checkpoint: {} }
      throw error
    }
    yield { messages, folder: 'all', checkpoint: {} }
    if (typeof data.nextPageToken !== 'string') break
    pageToken = data.nextPageToken
  }
}
