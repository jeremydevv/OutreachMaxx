import { safeStorage } from './secure-storage'
import { DatabaseSync } from 'node:sqlite'
import { app } from './platform'
import { mkdirSync, chmodSync, existsSync, readFileSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DeskState, MailDraft } from '../preload/desk'
import type { Workspace } from '../preload/outreach'

const collections = [
  'projects',
  'prospects',
  'opportunities',
  'drafts',
  'messages',
  'history',
  'accounts',
  'chats',
  'searches',
  'materials',
  'contextFacts'
] as const
export function emptyDesk(): DeskState {
  return {
    profile: {
      name: '',
      education: 'High school',
      school: '',
      location: '',
      availability: '',
      interests: []
    },
    materials: [],
    contextFacts: [],
    signature: '',
    aiModel: '',
    defaultAccountId: '',
    automatic: true,
    projects: [
      {
        id: 'default',
        name: 'Research outreach',
        goal: 'Find a research opportunity',
        createdAt: new Date().toISOString()
      }
    ],
    prospects: [],
    opportunities: [],
    drafts: [],
    messages: [],
    history: [],
    accounts: [],
    chats: [],
    searches: []
  }
}
export class DeskStore {
  private db: DatabaseSync
  private savedVersion = 0
  private decoded = new Map<string, { ciphertext: Buffer; text: string }>()
  constructor(directory = app.getPath('userData')) {
    if (!safeStorage.isEncryptionAvailable())
      throw new Error('Unlock your system credential store to open OutreachMaxx.')
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const path = join(directory, 'outreach.sqlite')
    this.db = new DatabaseSync(path)
    chmodSync(path, 0o600)
    this.db.exec(
      'PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS records (kind TEXT NOT NULL, id TEXT NOT NULL, value BLOB NOT NULL, PRIMARY KEY(kind,id)); PRAGMA user_version=1;'
    )
    if (!this.get('meta', 'workspace')) {
      const state = emptyDesk()
      const legacy = join(directory, 'workspace.v1.enc')
      if (existsSync(legacy)) {
        let old: Workspace
        try {
          old = JSON.parse(safeStorage.decryptString(readFileSync(legacy)))
        } catch {
          this.db.close()
          throw new Error(
            'Your existing workspace could not be migrated. The original has not been changed.'
          )
        }
        if (
          old.version !== 1 ||
          !Array.isArray(old.drafts) ||
          !Array.isArray(old.candidates) ||
          !old.profile
        )
          throw new Error('Unsupported existing workspace. The original has not been changed.')
        if (!existsSync(join(directory, 'workspace.v1.pre-sqlite.enc')))
          copyFileSync(legacy, join(directory, 'workspace.v1.pre-sqlite.enc'), 1)
        state.profile = old.profile
        state.prospects = old.candidates.map((c) => ({ ...c, projectId: 'default' }))
        state.drafts = old.drafts.map((d) => ({
          ...d,
          accountId: '',
          projectId: 'default',
          attachments: [],
          references: [],
          status: d.status === 'sending' ? 'unknown' : d.status,
          receipt: d.providerMessageId
        })) as MailDraft[]
      }
      this.save(state)
    }
  }
  private decode(kind: string, id: string, value: Uint8Array): string {
    const cacheKey = JSON.stringify([kind, id])
    const ciphertext = Buffer.from(value)
    const prior = this.decoded.get(cacheKey)
    if (prior?.ciphertext.equals(ciphertext)) return prior.text
    const text = safeStorage.decryptString(ciphertext)
    if (this.decoded.size >= 10000) this.decoded.clear()
    this.decoded.set(cacheKey, { ciphertext, text })
    return text
  }
  get<T>(kind: string, id: string): T | undefined {
    const row = this.db.prepare('SELECT value FROM records WHERE kind=? AND id=?').get(kind, id)
    return row ? (JSON.parse(this.decode(kind, id, row.value as Uint8Array)) as T) : undefined
  }
  put(kind: string, id: string, value: unknown): void {
    this.db
      .prepare(
        'INSERT INTO records(kind,id,value) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value'
      )
      .run(kind, id, safeStorage.encryptString(JSON.stringify(value)))
  }
  remove(kind: string, id: string): void {
    this.decoded.delete(JSON.stringify([kind, id]))
    this.db.prepare('DELETE FROM records WHERE kind=? AND id=?').run(kind, id)
  }
  load(): DeskState {
    const state = { ...emptyDesk(), ...this.get<Partial<DeskState>>('meta', 'workspace') }
    for (const kind of collections) {
      const rows = this.db
        .prepare('SELECT id,value FROM records WHERE kind=? ORDER BY rowid')
        .all(kind)
      Object.assign(state, {
        [kind]: rows.map((row) =>
          JSON.parse(this.decode(kind, String(row.id), row.value as Uint8Array))
        )
      })
    }
    return state
  }
  // Search writes its own incremental rows. Rebuild its local index on a full
  // workspace save or a commit from another SQLite connection.
  get workspaceRevision(): string {
    return (
      this.savedVersion + '/' + String(this.db.prepare('PRAGMA data_version').get()?.data_version)
    )
  }
  save(state: DeskState, extra: { kind: string; id: string; value: unknown }[] = []): void {
    this.transaction(() => {
      const meta = {
        profile: state.profile,
        profileRecords: state.profileRecords ?? [],
        suggestedRecords: state.suggestedRecords ?? [],
        lastImportedMaterialIds: state.lastImportedMaterialIds ?? [],
        matchingPreferences: state.matchingPreferences,
        archiveDays: state.archiveDays ?? 14,
        signature: state.signature,
        aiModel: state.aiModel,
        defaultAccountId: state.defaultAccountId,
        automatic: state.automatic
      }
      this.put('meta', 'workspace', meta)
      for (const kind of collections) {
        // Store only changed records: avoids encrypting/re-writing the entire mailbox on each edit.
        const prior = new Map(
          this.db
            .prepare('SELECT id,value FROM records WHERE kind=?')
            .all(kind)
            .map((r) => [String(r.id), this.decode(kind, String(r.id), r.value as Uint8Array)])
        )
        for (const item of state[kind]) {
          if (prior.get(item.id) !== JSON.stringify(item)) this.put(kind, item.id, item)
          prior.delete(item.id)
        }
        for (const id of prior.keys()) this.remove(kind, id)
      }
      for (const record of extra) this.put(record.kind, record.id, record.value)
    })
    this.savedVersion++
  }
  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const value = fn()
      this.db.exec('COMMIT')
      return value
    } catch (e) {
      this.db.exec('ROLLBACK')
      this.decoded.clear()
      throw e
    }
  }
  close(): void {
    this.decoded.clear()
    this.db.close()
  }
}
