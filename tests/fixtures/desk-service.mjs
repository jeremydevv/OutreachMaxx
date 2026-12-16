import { build } from 'esbuild'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
export async function harness({ legacyReciprocal = true, spaces = false } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'outreach-service-'))
  const key = 'desk_fixture_' + Math.random().toString(36).slice(2)
  const fixture = {
    sends: [],
    inbound: [],
    mode: 'ok',
    classification: {
      stage: 'In progress',
      reason: 'A substantive question',
      evidence: 'Can we talk?'
    },
    email: 'professor@example.test'
  }
  globalThis[key] = fixture
  const result = await build({
    ...(spaces
      ? {
          stdin: {
            contents:
              "export * from './src/main/desk-service'; export * from './src/main/spaces-store'",
            resolveDir: process.cwd(),
            loader: 'ts'
          }
        }
      : { entryPoints: ['src/main/desk-service.ts'] }),
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    plugins: [
      {
        name: 'isolated-services',
        setup(b) {
          b.onResolve(
            {
              filter:
                /^(electron|\.\/reach|\.\/secure-storage|\.\/mail-adapters|\.\/desk-ai|\.\/email-service|\.\/research)$/
            },
            (a) => ({ path: a.path, namespace: 'test' })
          )
          b.onLoad({ filter: /.*/, namespace: 'test' }, (a) => ({
            resolveDir: process.cwd(),
            contents:
              a.path === 'electron' || a.path === './secure-storage'
                ? `export const app={getAppPath:()=>'',getPath:()=>${JSON.stringify(directory)}};export const safeStorage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};export const dialog={showOpenDialog:async()=>({canceled:!globalThis[${JSON.stringify(key)}].files?.length,filePaths:globalThis[${JSON.stringify(key)}].files||[]})};`
                : a.path === './reach'
                  ? `import {runner} from './tests/fixtures/reach.ts';export {helperDirectory,verifyFacultyProfile} from './tests/fixtures/reach.ts';export const runReach=runner(globalThis[${JSON.stringify(key)}])`
                  : a.path === './mail-adapters'
                    ? `const f=globalThis[${JSON.stringify(key)}];export class ProviderSyncError extends Error{};export class SubmissionError extends Error{constructor(m,u){super(m);this.uncertain=u}};export async function credential(store,a){return store.get('secrets',a.id)};export async function submitMail(store,a,d){f.sends.push({a,d});await new Promise(r=>setTimeout(r,10));if(f.mode!=='ok')throw new SubmissionError('fixture failure',f.mode==='unknown');return 'receipt'};export async function* syncFixture(secret,a){yield {messages:f.inbound.filter(m=>m.accountId===a.id),folder:'INBOX',checkpoint:{uid:1}}};export const syncOutlook=syncFixture;export const syncGmail=syncFixture;`
                    : a.path === './email-service'
                      ? `const f=globalThis[${JSON.stringify(key)}];export async function authorizeEmail(provider){return {provider,email:f.email,accessToken:'fixture',refreshToken:'fixture',expiresAt:Date.now()+3600000}};export function cancelEmailConnection(){}`
                      : a.path === './research'
                        ? `export function contactOnPage(){return true};export function supportedResearchClaims(){return {eligibility:"Not confirmed"}};export async function readUniversityPage(url){(globalThis[${JSON.stringify(key)}].pagesRead??=[]).push(url);return 'fixture'}`
                        : `const f=globalThis[${JSON.stringify(key)}];export function cancelAi(){};export async function matchWithEvidence(input){(f.matchInputs??=[]).push(input.context);(f.prompts??=[]).push('Grounded matching: '+JSON.stringify(input.context));f.matchCalls=(f.matchCalls||0)+1;if(f.matchDelay)await f.matchDelay;if(f.matchFailure)throw Error('AI could not rank every profile.');return f.matches||input.candidates.map(c=>({id:c.person.id,score:c.evidence.length?50:0,reason:c.evidence.length?'Faculty evidence: '+c.evidence[0]:'No source evidence',selected:false}))};export async function askAi(prompt,model){(f.models??=[]).push(model);(f.prompts??=[]).push(prompt);if(prompt.startsWith('Extract profile records'))return JSON.stringify(f.records||[]);if(prompt.startsWith('Extract up to'))return JSON.stringify(f.candidates||[]);if(prompt.startsWith('Extract factual'))return JSON.stringify(f.contextFacts||[]);if(prompt.startsWith('Rank these cached')){if(f.matchResponses?.length)return f.matchResponses.shift();const people=JSON.parse(prompt.split('People: ')[1].split(' The previous response')[0]);return JSON.stringify(f.matches||people.map(p=>({id:p.id,score:50,reason:'Fixture match',selected:false})))};if(prompt.startsWith('Write a research outreach'))return JSON.stringify({subject:'Personalized research inquiry',body:'A source-backed introduction for review.'});return JSON.stringify(f.classification)}`
          }))
        }
      }
    ]
  })
  const file = join(directory, 'service.mjs')
  await writeFile(file, result.outputFiles[0].text)
  const mod = await import(pathToFileURL(file).href)
  fixture.email = 'student@example.test'
  await mod.performAction({ type: 'connectOauth', provider: 'gmail' })
  fixture.email = 'professor@example.test'
  await mod.performAction({ type: 'connectOauth', provider: 'outlook' })
  const add = (name, email) =>
    mod.performAction({
      type: 'addProspect',
      projectId: 'default',
      name,
      email,
      institution: 'Example University',
      sourceUrl: 'https://example.edu/faculty/' + email.split('@')[0]
    })
  if (legacyReciprocal) await add('Student Researcher', 'student@example.test')
  let s = await add('Test Professor', fixture.email)
  fixture.pagesRead = []
  const candidate = s.prospects.find((p) => p.email === fixture.email)
  s = await mod.performAction({ type: 'draft', candidateId: candidate.id })
  const draft = s.drafts[0]
  const review = await mod.reviewDraft(draft.id, draft.revision)
  return { mod, fixture, draft, review, directory, file }
}
