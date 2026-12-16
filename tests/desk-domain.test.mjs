import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { mkdtemp, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const dir = await mkdtemp(join(tmpdir(), 'outreach-desk-test-'))
await build({
  entryPoints: ['src/main/desk-domain.ts', 'src/main/desk-store.ts'],
  outdir: dir,
  bundle: true,
  write: true,
  platform: 'node',
  format: 'esm',
  plugins: [
    {
      name: 'electron-fixture',
      setup(b) {
        b.onResolve({ filter: /^(electron|\.\/secure-storage)$/ }, () => ({
          path: 'electron',
          namespace: 'test'
        }))
        b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
          contents: `export const app={getPath:()=>${JSON.stringify(dir)}};export const safeStorage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from('encrypted:'+Buffer.from(s).toString('base64')),decryptString:b=>{const v=b.toString();if(!v.startsWith('encrypted:'))throw Error('bad ciphertext');return Buffer.from(v.slice(10),'base64').toString()}}`
        }))
      }
    }
  ],
  outExtension: { '.js': '.mjs' }
})
const domain = await import(pathToFileURL(join(dir, 'desk-domain.mjs')).href)
const { DeskStore, emptyDesk } = await import(pathToFileURL(join(dir, 'desk-store.mjs')).href)
const msg = (props = {}) => ({
  id: 'm1',
  accountId: 'a',
  providerId: 'p1',
  messageId: '<reply>',
  from: 'prof@example.edu',
  to: ['student@example.com'],
  subject: 'Re: opportunity',
  body: 'Can we talk?',
  at: new Date().toISOString(),
  direction: 'inbound',
  references: ['<sent>'],
  automatic: false,
  attachmentNames: [],
  ...props
})
const state = () => {
  const s = emptyDesk()
  s.opportunities.push({
    id: 'op',
    candidateId: 'c',
    accountId: 'a',
    projectId: 'default',
    stage: 'Awaiting reply',
    automatic: true,
    notes: '',
    followUpAt: '2030-01-01'
  })
  s.messages.push(
    msg({
      id: 'sent',
      messageId: '<sent>',
      providerId: 's1',
      direction: 'outbound',
      opportunityId: 'op'
    })
  )
  return s
}
test('reply threading is account-scoped and never guesses from subject or sender', () => {
  const s = state()
  assert.equal(domain.matchingOpportunity(s, msg()).id, 'op')
  assert.equal(domain.matchingOpportunity(s, msg({ accountId: 'other' })), undefined)
  assert.equal(domain.matchingOpportunity(s, msg({ references: [] })), undefined)
})
test('sync replay does not duplicate messages and substantive replies stop no-response reminders', () => {
  const s = state()
  assert.equal(domain.ingest(s, msg()), true)
  assert.equal(s.opportunities[0].followUpAt, undefined)
  assert.equal(domain.ingest(s, msg({ providerId: 'different-folder' })), false)
  assert.equal(s.messages.length, 2)
})
test('out of office does not clear reminders; ambiguous conversations remain unassigned', () => {
  const s = state()
  domain.ingest(s, msg({ automatic: true }))
  assert.equal(s.opportunities[0].followUpAt, '2030-01-01')
  domain.ingest(s, msg({ id: 'm2', messageId: '<unrelated>', providerId: 'p2', references: [] }))
  assert.equal(s.messages.at(-1).opportunityId, undefined)
})
test('manual status pauses automation and undo retains provenance', () => {
  const s = state()
  const op = s.opportunities[0]
  domain.applyStage(s, op, 'Accepted', 'manual', 'Selected by user')
  assert.equal(op.automatic, false)
  assert.equal(s.history[0].before, 'Awaiting reply')
  domain.applyStage(s, op, s.history[0].before, 'undo', 'Undo')
  assert.equal(s.history.length, 2)
  assert.equal(op.stage, 'Awaiting reply')
})
test('review fingerprint covers sender, revision, attachments, and reply headers', () => {
  const d = {
    id: 'd',
    revision: 1,
    accountId: 'a',
    to: 'p@example.edu',
    subject: 'Hello',
    body: 'Body',
    attachments: [],
    references: []
  }
  const key = domain.draftFingerprint(d, 's@example.com')
  for (const patch of [
    { revision: 2 },
    { body: 'Changed' },
    { attachments: [{ id: 'new' }] },
    { references: ['<new>'] },
    { accountId: 'b' }
  ])
    assert.notEqual(domain.draftFingerprint({ ...d, ...patch }, 's@example.com'), key)
  assert.notEqual(domain.draftFingerprint(d, 'other@example.com'), key)
})
test('SQLite stores encrypted records and transaction rollback preserves the prior state', async () => {
  const d = await mkdtemp(join(tmpdir(), 'desk-db-'))
  const db = new DeskStore(d)
  const s = db.load()
  s.profile.name = 'Private Test Name'
  db.save(s)
  assert.equal(db.load().profile.name, 'Private Test Name')
  assert.throws(() =>
    db.transaction(() => {
      db.put('test', 'a', { secret: 'never committed' })
      throw Error('fail')
    })
  )
  assert.equal(db.get('test', 'a'), undefined)
  db.close()
  const reopened = new DeskStore(d)
  assert.equal(reopened.load().profile.name, 'Private Test Name')
  reopened.close()
  assert.equal(
    (await readFile(join(d, 'outreach.sqlite'))).includes(Buffer.from('Private Test Name')),
    false
  )
})
test('encrypted legacy workspace migrates once with a backup and holds interrupted sends', async () => {
  const d = await mkdtemp(join(tmpdir(), 'desk-migration-'))
  const legacy = {
    version: 1,
    profile: { name: 'Migrated' },
    candidates: [],
    drafts: [{ id: 'd', status: 'sending' }]
  }
  const encoded = Buffer.from('encrypted:' + Buffer.from(JSON.stringify(legacy)).toString('base64'))
  await writeFile(join(d, 'workspace.v1.enc'), encoded)
  const db = new DeskStore(d)
  assert.equal(db.load().drafts[0].status, 'unknown')
  assert.deepEqual(await readFile(join(d, 'workspace.v1.pre-sqlite.enc')), encoded)
  db.close()
  const reopened = new DeskStore(d)
  assert.equal(reopened.load().profile.name, 'Migrated')
  reopened.close()
})
test('corrupt legacy data is not replaced with an empty workspace', async () => {
  const d = await mkdtemp(join(tmpdir(), 'desk-corrupt-'))
  await writeFile(join(d, 'workspace.v1.enc'), 'bad ciphertext')
  assert.throws(() => new DeskStore(d), /not been changed/)
  assert.equal(await readFile(join(d, 'workspace.v1.enc'), 'utf8'), 'bad ciphertext')
})

test('record cache observes updates and never masks changed ciphertext', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'desk-cache-'))
  const store = new DeskStore(directory)
  store.put('test', 'cached', { value: 'first' })
  assert.equal(store.get('test', 'cached').value, 'first')
  store.put('test', 'cached', { value: 'changed' })
  assert.equal(store.get('test', 'cached').value, 'changed')
  const { DatabaseSync } = await import('node:sqlite')
  const external = new DatabaseSync(join(directory, 'outreach.sqlite'))
  external
    .prepare('UPDATE records SET value=? WHERE kind=? AND id=?')
    .run(Buffer.from('corrupt'), 'test', 'cached')
  assert.throws(() => store.get('test', 'cached'))
  external.close()
  store.close()
})

test('recovered state and encrypted archive commit atomically so a failed save cannot cause duplicate recovery', async () => {
  const d = await mkdtemp(join(tmpdir(), 'desk-recovery-atomic-')),
    store = new DeskStore(d),
    before = store.load(),
    next = structuredClone(before)
  next.profile.name = 'Recovered fixture profile'
  assert.throws(() =>
    store.save(next, [
      { kind: 'recovery', id: 'archive', value: { complete: true } },
      { kind: 'recovery', id: 'invalid', value: 1n }
    ])
  )
  assert.equal(store.load().profile.name, before.profile.name)
  assert.equal(store.get('recovery', 'archive'), undefined)
  store.save(next, [{ kind: 'recovery', id: 'archive', value: { complete: true } }])
  store.close()
  const reopened = new DeskStore(d)
  assert.equal(reopened.load().profile.name, 'Recovered fixture profile')
  assert.equal(reopened.get('recovery', 'archive').complete, true)
  reopened.close()
})
