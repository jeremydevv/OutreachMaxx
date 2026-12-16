import { safeStorage } from './secure-storage'
import { app } from 'electron'
import { mkdir, readFile, rename, chmod, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { ApiProvider } from '../preload/api'

export type CredentialRecord = {
  version: 1
  active: { kind: 'api'; provider: ApiProvider } | { kind: 'chatgpt'; clientId: string } | null
  apiKeys: Partial<Record<ApiProvider, string>>
  account?: {
    token: string
    expires: number
    origin: string
    catalog?: { revision: string; acceptedAt: number; device?: string }
  }
  hostId?: string
  spacesAI?: import('../preload/spaces').DraftProvider | null
  spacesRouter?: import('../preload/spaces').RouterRoute
  chatgpt?: Record<string, ChatGPTCredential>
}

export type ChatGPTCredential = {
  clientId: string
  subject: string
  email?: string
  idToken: string
  accessToken: string
  refreshToken: string
  scopes: string[]
  expiresAt: number
}

function credentialPath(): string {
  return join(app.getPath('userData'), 'credentials.v2.enc')
}

function requireEncryption(): void {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Secure credential storage is unavailable on this device.')
  }
}

export async function readCredentials(): Promise<CredentialRecord> {
  requireEncryption()
  let encrypted: Buffer
  try {
    encrypted = await readFile(credentialPath())
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      // Compatible legacy connections are imported only if their key is available without a dialog.
      try {
        const legacy = JSON.parse(
          safeStorage.decryptString(
            await readFile(join(app.getPath('userData'), 'credentials.v1.enc'))
          )
        ) as CredentialRecord
        if (legacy.version === 1 && legacy.apiKeys && typeof legacy.apiKeys === 'object') {
          await writeCredentials(legacy)
          return legacy
        }
      } catch {
        /* The original remains intact; a new connection can be saved independently. */
      }
      return { version: 1, active: null, apiKeys: {} }
    }
    throw error
  }
  const parsed: unknown = JSON.parse(safeStorage.decryptString(encrypted))
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !('version' in parsed) ||
    parsed.version !== 1 ||
    !('apiKeys' in parsed) ||
    typeof parsed.apiKeys !== 'object'
  ) {
    throw new Error('Stored credentials could not be read.')
  }
  const record = parsed as CredentialRecord
  if (
    record.apiKeys?.openrouter &&
    !record.spacesRouter &&
    record.spacesAI?.provider === 'openrouter'
  )
    record.spacesRouter = record.spacesAI.route
  return record
}

export async function writeCredentials(record: CredentialRecord): Promise<void> {
  requireEncryption()
  const target = credentialPath()
  await mkdir(dirname(target), { recursive: true, mode: 0o700 })
  const temporary = `${target}.${randomUUID()}.tmp`
  const encrypted = safeStorage.encryptString(JSON.stringify(record))
  try {
    await writeFile(temporary, encrypted, { mode: 0o600, flag: 'wx' })
    await rename(temporary, target)
    if (process.platform !== 'win32') await chmod(target, 0o600)
  } catch (error) {
    await unlink(temporary).catch(() => undefined)
    throw error
  }
}

let updateQueue: Promise<unknown> = Promise.resolve()

export function updateCredentials<T>(
  mutate: (record: CredentialRecord) => T | Promise<T>
): Promise<T> {
  const operation = updateQueue.then(async () => {
    const record = await readCredentials()
    const result = await mutate(record)
    await writeCredentials(record)
    return result
  })
  updateQueue = operation.catch(() => undefined)
  return operation
}
