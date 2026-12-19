import { app } from './platform'
import { readFileSync } from 'node:fs'
import { mkdir, writeFile, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { safeStorage } from './secure-storage'

export type MailProvider = 'gmail' | 'outlook'
export type OAuthClient = { managedGmail?: true; clientId: string; clientSecret?: string }
declare const __DESKTOP_CLIENTS__: Record<MailProvider, string> | undefined
const defaults = typeof __DESKTOP_CLIENTS__ === 'undefined' ? undefined : __DESKTOP_CLIENTS__
export function mailOptions(): {
  custom: Record<MailProvider, boolean>
  managed: Record<MailProvider, boolean>
} {
  const data = readConfig()
  return {
    custom: { gmail: !!data.OUTREACH_GMAIL_CLIENT_ID, outlook: !!data.OUTREACH_OUTLOOK_CLIENT_ID },
    managed: { gmail: !!defaults?.gmail, outlook: !!defaults?.outlook }
  }
}
function configPath(): string {
  return join(app.getPath('userData'), 'oauth-clients.json')
}
function readConfig(): Record<string, unknown> {
  try {
    const data: unknown = JSON.parse(readFileSync(configPath(), 'utf8'))
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error()
    return data as Record<string, unknown>
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw new Error('The existing email configuration is unreadable and was not changed.')
  }
}
function registration(provider: MailProvider, input: OAuthClient): OAuthClient {
  if (!['outlook', 'gmail'].includes(provider) || !input || typeof input !== 'object')
    throw new Error('Choose Gmail or Outlook.')
  const clientId = typeof input.clientId === 'string' ? input.clientId.trim() : ''
  if (provider === 'outlook') {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clientId))
      throw new Error('Enter the Microsoft application ID as a UUID.')
    return { clientId }
  }
  if (!/^[A-Za-z0-9_-]{1,240}\.apps\.googleusercontent\.com$/.test(clientId))
    throw new Error('Enter a Google desktop client ID ending in .apps.googleusercontent.com.')
  const secret = input.clientSecret
  if (
    typeof secret !== 'string' ||
    !secret.trim() ||
    secret.length > 4096 ||
    /[\r\n\0]/.test(secret)
  )
    throw new Error('Enter the client secret for this Google desktop app.')
  return { clientId, clientSecret: secret.trim() }
}

export function readOAuthClient(provider: MailProvider): OAuthClient {
  const id = provider === 'gmail' ? 'OUTREACH_GMAIL_CLIENT_ID' : 'OUTREACH_OUTLOOK_CLIENT_ID'
  // Keep the client ID and secret from the same registration.
  const data = readConfig()
  const saved = data[id]
  if (typeof saved === 'string' && saved) {
    const encrypted = data.OUTREACH_GMAIL_CLIENT_SECRET_ENCRYPTED
    const clientSecret =
      provider === 'gmail' && typeof encrypted === 'string'
        ? safeStorage.decryptString(Buffer.from(encrypted, 'base64'))
        : undefined
    return registration(provider, { clientId: saved, clientSecret })
  }
  const clientId = process.env[id]?.trim()
  if (!clientId) {
    const id = defaults?.[provider]
    if (!id) return { clientId: '' }
    if (provider === 'gmail') return { clientId: id, managedGmail: true }
    return registration(provider, { clientId: id })
  }
  return registration(provider, {
    clientId,
    clientSecret: provider === 'gmail' ? process.env.OUTREACH_GMAIL_CLIENT_SECRET : undefined
  })
}
let writing: Promise<unknown> = Promise.resolve()
export function configureOAuthClient(
  provider: MailProvider,
  input: OAuthClient | null
): Promise<void> {
  const operation = writing.then(async () => {
    const data = readConfig()
    delete data.OUTREACH_GMAIL_CLIENT_SECRET
    if (input === null) {
      if (!['gmail', 'outlook'].includes(provider) || !defaults?.[provider])
        throw Error('No default registration available.')
      if (provider === 'gmail') {
        delete data.OUTREACH_GMAIL_CLIENT_ID
        delete data.OUTREACH_GMAIL_CLIENT_SECRET_ENCRYPTED
      } else delete data.OUTREACH_OUTLOOK_CLIENT_ID
    } else {
      const { clientId, clientSecret } = registration(provider, input)
      if (provider === 'outlook') data.OUTREACH_OUTLOOK_CLIENT_ID = clientId
      else {
        data.OUTREACH_GMAIL_CLIENT_ID = clientId
        delete data.OUTREACH_GMAIL_CLIENT_SECRET_ENCRYPTED
        if (clientSecret) {
          if (!safeStorage.isEncryptionAvailable())
            throw new Error('Unlock your system credential store to save this registration.')
          data.OUTREACH_GMAIL_CLIENT_SECRET_ENCRYPTED = safeStorage
            .encryptString(clientSecret)
            .toString('base64')
        }
      }
    }
    await mkdir(app.getPath('userData'), { recursive: true, mode: 0o700 })
    const temporary = configPath() + '.tmp-' + randomUUID()
    try {
      await writeFile(temporary, JSON.stringify(data), { mode: 0o600, flag: 'wx' })
      await rename(temporary, configPath())
    } finally {
      await unlink(temporary).catch(() => undefined)
    }
  })
  writing = operation.catch(() => undefined)
  return operation
}
