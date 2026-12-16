import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { mkdtemp, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
async function harness() {
  const dir = await mkdtemp(join(tmpdir(), 'outreach-workspace-unit-'))
  const fixture = { email: 'student@example.com', count: 0, mode: 'accept' }
  const key = 'fixture_' + Math.random().toString(36).slice(2)
  globalThis[key] = fixture
  const result = await build({
    entryPoints: ['src/main/workspace.ts'],
    bundle: true,
    write: false,
    platform: 'node',
    // Exercise the Mac credential contract through fixtures on every CI host.
    define: { 'process.platform': JSON.stringify('darwin') },
    format: 'esm',
    plugins: [
      {
        name: 'fixtures',
        setup(b) {
          b.onResolve(
            {
              filter:
                /^(electron|\.\/secure-storage|\.\/email-service|\.\/ai-service|\.\/research)$/
            },
            (a) => ({ path: a.path, namespace: 'test' })
          )
          b.onLoad({ filter: /.*/, namespace: 'test' }, (a) => ({
            contents:
              a.path === 'electron' || a.path === './secure-storage'
                ? `export const app={getPath:()=>${JSON.stringify(dir)}}; export const safeStorage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};`
                : a.path === './email-service'
                  ? `const s=globalThis[${JSON.stringify(key)}]; export class EmailSendError extends Error{constructor(m,u){super(m);this.uncertain=u}} export async function getEmailStatus(){return {connected:true,email:s.email}} export async function sendEmail(m){s.count++;s.message=m;await new Promise(r=>setTimeout(r,10));if(s.mode!=='accept')throw new EmailSendError('fixture',s.mode==='unknown');return {providerMessageId:'test-receipt'}}`
                  : a.path === './research'
                    ? `export async function readUniversityPage(){return 'prof@example.edu'}export function contactOnPage(h,e){return h.includes(e)}`
                    : `export async function researchProfessors(){return '[]'}`
          }))
        }
      }
    ]
  })
  const file = join(dir, 'workspace.mjs')
  await writeFile(file, result.outputFiles[0].text)
  const mod = await import(pathToFileURL(file).href)
  await mod.saveProfile(
    {
      name: 'Alex',
      education: 'High school',
      school: '',
      location: '',
      availability: '',
      interests: ['Water']
    },
    true
  )
  let w = await mod.addProfessor({
    name: 'Professor',
    institution: 'Example',
    email: 'prof@example.edu',
    sourceUrl: 'https://example.edu/faculty'
  })
  w = await mod.saveDraft({ candidateId: w.candidates[0].id, subject: 'Hello', body: 'Exact body' })
  return { mod, fixture, dir, file, draft: w.drafts[0] }
}
test('actual workspace serializes duplicate send attempts and persists exact receipt', async () => {
  const { mod, fixture, draft, dir } = await harness()
  const results = await Promise.allSettled([
    mod.sendDraft(draft.id, 1, fixture.email),
    mod.sendDraft(draft.id, 1, fixture.email)
  ])
  assert.equal(results[0].status, 'fulfilled')
  assert.equal(results[1].status, 'rejected')
  assert.equal(fixture.count, 1)
  assert.equal(fixture.message.body, 'Exact body')
  const saved = JSON.parse(await readFile(join(dir, 'workspace.v1.enc'), 'utf8'))
  assert.equal(saved.drafts[0].status, 'sent')
  assert.equal(saved.drafts[0].providerMessageId, 'test-receipt')
})
test('uncertain outcome persists hold and blocks retry', async () => {
  const { mod, fixture, draft } = await harness()
  fixture.mode = 'unknown'
  const w = await mod.sendDraft(draft.id, 1, fixture.email)
  assert.equal(w.drafts[0].status, 'unknown')
  await assert.rejects(mod.sendDraft(draft.id, 1, fixture.email), /hold/)
  assert.equal(fixture.count, 1)
})
test('changed sender or stale review never invokes transport', async () => {
  const { mod, fixture, draft } = await harness()
  await assert.rejects(mod.sendDraft(draft.id, 0, fixture.email), /changed/)
  await assert.rejects(mod.sendDraft(draft.id, 1, 'different@example.com'), /account changed/)
  assert.equal(fixture.count, 0)
})
test('restart converts durable sending intent into unknown without resending', async () => {
  const { dir, file, draft } = await harness()
  const path = join(dir, 'workspace.v1.enc')
  const w = JSON.parse(await readFile(path, 'utf8'))
  w.drafts[0].status = 'sending'
  await writeFile(path, JSON.stringify(w))
  const fresh = await import(pathToFileURL(file).href + '?restart')
  const resumed = await fresh.getWorkspace()
  assert.equal(resumed.drafts[0].id, draft.id)
  assert.equal(resumed.drafts[0].status, 'unknown')
})
