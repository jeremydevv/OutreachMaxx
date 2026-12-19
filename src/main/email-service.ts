import { readCredentials } from './credentials'
import { accountOrigin, browserHandoff, respondToCallback } from './browser-handoff'
import { safeStorage } from './secure-storage'
import { app, shell } from './platform'
import { createServer, type Server } from 'node:http'
import { randomBytes, createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { readFile, writeFile, mkdir, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { mailOptions, readOAuthClient, type OAuthClient } from './oauth-config'
import type { EmailStatus } from '../preload/outreach'
import { emailAddress, text } from './outreach-domain'

type Provider = 'gmail' | 'outlook'
export type Saved = {
  managedGmail?: true
  provider: Provider
  email: string
  accessToken: string
  refreshToken: string
  expiresAt: number
  clientId?: string
  clientSecret?: string
}
type Message = { to: string; subject: string; body: string; messageId: string; from?: string }
const endpoints = {
  gmail: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    scope:
      'openid email https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly'
  },
  outlook: {
    authorize: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scope:
      'openid email offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Send https://graph.microsoft.com/Mail.Read'
  }
}
let cancelCurrent: (() => void) | undefined
let sending = false
let committingConnection = false
function client(provider: Provider): string {
  try {
    return readOAuthClient(provider).clientId
  } catch {
    return ''
  }
}
function path(): string {
  return join(app.getPath('userData'), 'email.v1.enc')
}
function secure(): void {
  if (!safeStorage.isEncryptionAvailable())
    throw new Error('Secure email storage is unavailable on this device.')
}
export async function read(): Promise<Saved | null> {
  secure()
  try {
    const s = JSON.parse(safeStorage.decryptString(await readFile(path()))) as Saved
    if (
      !['gmail', 'outlook'].includes(s.provider) ||
      !s.accessToken ||
      !s.refreshToken ||
      !Number.isFinite(s.expiresAt)
    )
      throw Error('invalid')
    emailAddress(s.email)
    return s
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw new Error('Your email connection could not be read. Reconnect your email.')
  }
}
export async function refreshSession(saved: Saved): Promise<Saved> {
  if (saved.expiresAt > Date.now() + 60000) return saved
  const p = tokenParams(saved.provider, saved.clientId ? (saved as OAuthClient) : undefined)
  p.set('grant_type', 'refresh_token')
  p.set('refresh_token', saved.refreshToken)
  const data = await exchange(saved.provider, saved, p)
  return tokens(saved.provider, saved.email, data, saved)
}
async function save(s: Saved): Promise<void> {
  secure()
  await mkdir(app.getPath('userData'), { recursive: true, mode: 0o700 })
  const temp = `${path()}.${randomUUID()}.tmp`
  try {
    await writeFile(temp, safeStorage.encryptString(JSON.stringify(s)), { mode: 0o600, flag: 'wx' })
    await rename(temp, path())
  } catch (e) {
    await unlink(temp).catch(() => undefined)
    throw e
  }
}
export async function getEmailStatus(): Promise<EmailStatus> {
  let s: Saved | null = null
  let error: string | undefined
  try {
    s = await read()
  } catch {
    error =
      'Your email connection could not be read. Reconnect your email, or unlock your system credential store.'
  }
  return {
    error,
    connected: !!s,
    email: s?.email ?? null,
    provider: s?.provider ?? null,
    ...mailOptions(),
    available: { gmail: !!client('gmail'), outlook: !!client('outlook') }
  }
}
export function cancelEmailConnection(): void {
  cancelCurrent?.()
}
export async function disconnectEmail(): Promise<void> {
  if (committingConnection)
    throw new Error('Your email connection is finishing. Wait a moment, then disconnect.')
  if (sending) throw new Error('Wait for the current send to finish.')
  cancelEmailConnection()
  await unlink(path()).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
}
async function json(url: string, init: RequestInit): Promise<Record<string, unknown>> {
  const r = await fetch(url, {
    ...init,
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    cache: 'no-store'
  })
  if (!r.ok) throw new Error('Email authorization was not accepted. Try connecting again.')
  const raw = await r.text()
  if (raw.length > 100000) throw new Error('Email provider response was too large.')
  const value: unknown = JSON.parse(raw)
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Email provider returned an invalid response.')
  return value as Record<string, unknown>
}
async function desktopBearer(): Promise<string> {
  const account = (await readCredentials()).account
  if (!account || account.origin !== accountOrigin() || account.expires * 1000 <= Date.now())
    throw Error('Sign in to OutreachMaxx to use Gmail, or use your own Gmail app.')
  return account.token
}

async function exchange(
  provider: Provider,
  registration: Partial<OAuthClient>,
  body: URLSearchParams
): Promise<Record<string, unknown>> {
  if (provider === 'gmail' && registration.managedGmail === true) {
    if (registration.clientSecret || body.has('client_secret'))
      throw Error('Invalid Gmail registration.')
    const origin = accountOrigin()
    return json(origin + '/api/auth/desktop/gmail', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: origin,
        Authorization: 'Bearer ' + (await desktopBearer())
      },
      body: JSON.stringify(Object.fromEntries(body))
    })
  }
  return json(endpoints[provider].token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  })
}
function tokenParams(
  provider: Provider,
  registration = readOAuthClient(provider)
): URLSearchParams {
  const p = new URLSearchParams({ client_id: registration.clientId })
  if (provider === 'gmail' && registration.clientSecret)
    p.set('client_secret', registration.clientSecret)
  return p
}
function tokens(
  provider: Provider,
  email: string,
  data: Record<string, unknown>,
  previous?: Saved
): Saved {
  if (
    typeof data.access_token !== 'string' ||
    !data.access_token ||
    typeof data.expires_in !== 'number' ||
    data.expires_in <= 0 ||
    !Number.isFinite(data.expires_in)
  )
    throw new Error('The email provider returned an invalid session.')
  const refreshToken =
    typeof data.refresh_token === 'string' ? data.refresh_token : previous?.refreshToken
  if (!refreshToken)
    throw new Error(
      'Offline access was not granted. Remove the app from your email account permissions and connect again.'
    )
  return {
    ...previous,
    provider,
    email,
    accessToken: data.access_token,
    refreshToken,
    expiresAt: Date.now() + data.expires_in * 1000
  }
}
export async function connectEmail(provider: Provider): Promise<EmailStatus> {
  const saved = await authorizeSession(provider, true)
  return {
    connected: true,
    email: saved.email,
    provider: saved.provider,
    ...mailOptions(),
    available: { gmail: !!client('gmail'), outlook: !!client('outlook') }
  }
}
// The multi-account workspace owns its encrypted per-account records. Do not stage
// these credentials in the legacy single-account file.
export function authorizeEmail(provider: Provider): Promise<Saved> {
  return authorizeSession(provider, false)
}
async function authorizeSession(provider: Provider, persist: boolean): Promise<Saved> {
  if (provider !== 'gmail' && provider !== 'outlook') throw new Error('Choose Google or Microsoft.')
  if (sending) throw new Error('Wait for the current send to finish.')
  if (cancelCurrent) throw new Error('Email sign-in is already open. Finish or cancel it first.')
  secure()
  const registration = readOAuthClient(provider)
  if (!registration.clientId)
    throw new Error('Set up the email provider in Settings before connecting an account.')
  if (registration.managedGmail) {
    await desktopBearer()
    if (cancelCurrent || sending) throw Error('Finish the current email action first.')
  }
  const state = randomBytes(32).toString('base64url')
  const verifier = randomBytes(48).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  // Entra's registered public-client redirect is http://localhost; it ignores
  // the ephemeral port but requires the path to match exactly.
  const callbackPath = provider === 'gmail' ? '/callback' : '/'
  let server: Server | undefined
  let timer: NodeJS.Timeout | undefined
  let settled = false
  let processing = false
  let committing = false
  return new Promise<Saved>((resolve, reject) => {
    const finish = (error?: Error, result?: Saved): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      cancelCurrent = undefined
      server?.close()
      if (error) reject(error)
      else resolve(result!)
    }
    cancelCurrent = () => {
      if (!committing)
        finish(new Error('Email sign-in canceled. Your previous connection is unchanged.'))
    }
    server = createServer(async (req, res) => {
      const address = server?.address()
      if (!address || typeof address === 'string' || settled || processing) {
        respondToCallback(res, provider, 'ended')
        return
      }
      const host = (provider === 'gmail' ? '127.0.0.1:' : 'localhost:') + address.port
      const redirect = 'http://' + host + callbackPath
      if (
        req.method !== 'GET' ||
        req.headers.host !== host ||
        !req.url ||
        req.url.split('?')[0] !== callbackPath
      ) {
        res.writeHead(404, { 'Cache-Control': 'no-store' }).end()
        return
      }
      const url = new URL(req.url, redirect)
      const received = url.searchParams.get('state') || ''
      if (
        url.searchParams.getAll('state').length !== 1 ||
        !/^[A-Za-z0-9_-]{43}$/.test(received) ||
        received.length !== state.length ||
        !timingSafeEqual(Buffer.from(received), Buffer.from(state))
      ) {
        respondToCallback(res, provider, 'invalid')
        return
      }
      const code = url.searchParams.get('code')
      if (!code || url.searchParams.has('error') || url.searchParams.getAll('code').length !== 1) {
        respondToCallback(res, provider, url.searchParams.has('error') ? 'denied' : 'invalid')
        finish(new Error('Email access was not granted. You can try again.'))
        return
      }
      processing = true
      respondToCallback(res, provider, 'checking')
      server?.close()
      try {
        const p = tokenParams(provider, registration)
        p.set('grant_type', 'authorization_code')
        p.set('code', code)
        p.set('redirect_uri', redirect)
        p.set('code_verifier', verifier)
        const data = await exchange(provider, registration, p)
        if (typeof data.access_token !== 'string')
          throw new Error('The email provider did not return a session.')
        const identity = await json(
          provider === 'gmail'
            ? 'https://openidconnect.googleapis.com/v1/userinfo'
            : 'https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName',
          { headers: { Authorization: `Bearer ${data.access_token}` } }
        )
        if (provider === 'gmail' && identity.email_verified !== true)
          throw new Error('Google has not verified this email address.')
        const address = emailAddress(
          provider === 'gmail' ? identity.email : identity.mail || identity.userPrincipalName
        )
        const saved = { ...tokens(provider, address, data), ...registration }
        if (settled) return
        committing = true
        clearTimeout(timer)
        committingConnection = true
        try {
          if (persist) await save(saved)
        } finally {
          committingConnection = false
        }
        finish(undefined, saved)
      } catch {
        finish(
          new Error('Email sign-in could not be completed. Check the client setup and try again.')
        )
      }
    })
    server.on('error', () =>
      finish(new Error('Could not open the local sign-in callback. Try again.'))
    )
    server.listen(0, '127.0.0.1', () => {
      const port = (server!.address() as { port: number }).port
      const redirect = `http://${provider === 'gmail' ? '127.0.0.1' : 'localhost'}:${port}${callbackPath}`
      const url = new URL(endpoints[provider].authorize)
      for (const [k, v] of Object.entries({
        client_id: registration.clientId,
        redirect_uri: redirect,
        response_type: 'code',
        scope: endpoints[provider].scope,
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        prompt: provider === 'gmail' ? 'consent select_account' : 'select_account',
        ...(provider === 'gmail' ? { access_type: 'offline' } : {})
      }))
        url.searchParams.set(k, v)
      void shell
        .openExternal(browserHandoff(provider, url))
        .catch(() => finish(new Error('Could not open your browser. Try again.')))
    })
    timer = setTimeout(() => finish(new Error('Email sign-in timed out. Try again.')), 180000)
  })
}
export class EmailSendError extends Error {
  readonly uncertain: boolean
  constructor(message: string, uncertain: boolean) {
    super(message)
    this.name = 'EmailSendError'
    this.uncertain = uncertain
  }
}
export function validateMessage(m: Message): Message {
  if (!m || typeof m !== 'object') throw new EmailSendError('Check the email message.', false)
  const to = emailAddress(m.to)
  const subject = text(m.subject, 'subject', 200)
  const body = text(m.body, 'email body', 20000)
  if (
    /[\r\n]/.test(subject) ||
    typeof m.messageId !== 'string' ||
    !/^[a-zA-Z0-9-]{1,80}$/.test(m.messageId)
  )
    throw new EmailSendError('Check the email subject or message ID.', false)
  return { ...m, to, subject, body }
}
function encodeSubject(subject: string): string {
  const chunks: string[] = []
  let chunk = ''
  for (const character of subject) {
    if (Buffer.byteLength(chunk + character, 'utf8') > 42) {
      chunks.push(chunk)
      chunk = ''
    }
    chunk += character
  }
  if (chunk) chunks.push(chunk)
  return chunks.map((value) => `=?UTF-8?B?${Buffer.from(value).toString('base64')}?=`).join('\r\n ')
}
export function encodeMessage(input: Message, from: string): string {
  const m = validateMessage(input)
  const sender = emailAddress(from)
  const mime = [
    `From: ${sender}`,
    `To: ${m.to}`,
    `Subject: ${encodeSubject(m.subject)}`,
    `Message-ID: <${m.messageId}@outreachmaxx.local>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(m.body)
      .toString('base64')
      .match(/.{1,76}/g)!
      .join('\r\n')
  ].join('\r\n')
  return Buffer.from(mime).toString('base64url')
}
export async function sendWithToken(
  provider: Provider,
  token: string,
  from: string,
  input: Message,
  fetcher: typeof fetch = fetch
): Promise<{ providerMessageId: string }> {
  const m = validateMessage(input)
  const url =
    provider === 'gmail'
      ? 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send'
      : 'https://graph.microsoft.com/v1.0/me/sendMail'
  const body =
    provider === 'gmail'
      ? { raw: encodeMessage(m, from) }
      : {
          message: {
            subject: m.subject,
            body: { contentType: 'Text', content: m.body },
            toRecipients: [{ emailAddress: { address: m.to } }],
            internetMessageHeaders: [{ name: 'X-OutreachMaxx-ID', value: m.messageId }]
          },
          saveToSentItems: true
        }
  let response: Response
  try {
    response = await fetcher(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      cache: 'no-store'
    })
  } catch {
    throw new EmailSendError(
      'Send status is unknown. Check your Sent folder before sending again.',
      true
    )
  }
  if (!response.ok)
    throw new EmailSendError(
      'The email provider did not accept the request.',
      response.status >= 500 || response.status === 408
    )
  if (provider === 'outlook') {
    if (response.status !== 202)
      throw new EmailSendError('Microsoft returned an unexpected send response.', true)
    return { providerMessageId: response.headers.get('request-id') || `accepted:${m.messageId}` }
  }
  try {
    const raw = await response.text()
    if (raw.length > 100000) throw Error()
    const result = JSON.parse(raw)
    if (typeof result.id !== 'string' || !result.id) throw Error()
    return { providerMessageId: result.id }
  } catch {
    throw new EmailSendError('Send status is unknown. Check your Gmail Sent folder.', true)
  }
}
export async function sendEmail(input: Message): Promise<{ providerMessageId: string }> {
  if (sending || cancelCurrent)
    throw new EmailSendError('Finish the current email action first.', false)
  sending = true
  try {
    let saved = await read()
    if (!saved) throw new EmailSendError('Connect your sending email first.', false)
    if (input.from && emailAddress(input.from) !== saved.email)
      throw new EmailSendError('The sender changed. Review your message again.', false)
    if (saved.expiresAt < Date.now() + 60000) {
      try {
        const p = tokenParams(saved.provider, saved.clientId ? (saved as OAuthClient) : undefined)
        p.set('grant_type', 'refresh_token')
        p.set('refresh_token', saved.refreshToken)
        const data = await exchange(saved.provider, saved, p)
        saved = tokens(saved.provider, saved.email, data, saved)
        await save(saved)
      } catch {
        throw new EmailSendError('Reconnect your email before sending. Nothing was sent.', false)
      }
    }
    return await sendWithToken(saved.provider, saved.accessToken, saved.email, input)
  } finally {
    sending = false
  }
}
