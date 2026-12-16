import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
async function harness(mode = 'ok') {
  const id = 'rpc_' + Math.random().toString(36).slice(2)
  const state = { mode, requests: [], spawns: [], killed: 0 }
  globalThis[id] = state
  const directory = await mkdtemp(join(tmpdir(), 'outreach-ai-'))
  const built = await build({
    entryPoints: ['src/main/desk-ai.ts'],
    define: { 'process.resourcesPath': JSON.stringify('/fixture/resources') },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    plugins: [
      {
        name: 'isolated-rpc',
        setup(b) {
          b.onResolve(
            {
              filter: /^(electron|node:child_process|node:fs|\.\/ai-service|\.\/provider-client)$/
            },
            (a) => ({ path: a.path, namespace: 'test' })
          )
          b.onLoad({ filter: /.*/, namespace: 'test' }, (a) => ({
            contents:
              a.path === 'electron'
                ? `export const app={getPath:()=>'/fixture/app-owned',getAppPath:()=>'/fixture/app',getVersion:()=>'0.2.0'}`
                : a.path === 'node:fs'
                  ? `export function mkdirSync(){};export function existsSync(){return true}`
                  : a.path === './ai-service'
                    ? `export async function activeCredential(){await globalThis[${JSON.stringify(id)}].credentialDelay;return {provider:'chatgpt',credential:'fixture-private-token'}};export async function getAvailableModels(){return [{id:'fixture-model'}]};export async function sendAiPrompt(){throw Error('API fallback forbidden')}`
                    : a.path === './provider-client'
                      ? `export async function runProviderPrompt(){throw Error('API fallback forbidden')}`
                      : `import {EventEmitter} from 'node:events';const f=globalThis[${JSON.stringify(id)}];export function spawn(executable,args,options){f.spawns.push({executable,args,options});const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();const emit=(value)=>child.stdout.emit('data',Buffer.from(JSON.stringify(value)+'\\n'));child.kill=()=>{f.killed++;queueMicrotask(()=>child.emit('exit',0))};child.stdin={write(line){const m=JSON.parse(line);f.requests.push(m);queueMicrotask(()=>{if(m.method==='initialize')emit({id:m.id,result:{}});if(m.method==='thread/start')emit({id:m.id,result:{thread:{id:'thread'}}});if(m.method==='turn/start'){emit({id:m.id,result:{}});if(f.mode==='pending')return;if(f.mode==='limit'){emit({id:987,method:'private/action',params:{}});emit({method:'turn/completed',params:{turn:{status:'failed'}}});return}emit({id:987,method:'private/action',params:{}});emit({method:'item/agentMessage/delta',params:{delta:'Hello '}});emit({method:'item/agentMessage/delta',params:{delta:'world'}});emit({method:'turn/completed',params:{turn:{status:'completed'}}})}})}};return child}`
          }))
        }
      }
    ]
  })
  const file = join(directory, 'ai.mjs')
  await writeFile(file, built.outputFiles[0].text)
  return { api: await import(pathToFileURL(file)), state }
}
test('ChatGPT streams through app-owned RPC and rejects external action requests', async () => {
  const h = await harness()
  const deltas = []
  assert.equal(await h.api.askAi('Hello', false, (d) => deltas.push(d)), 'Hello world')
  assert.deepEqual(deltas, ['Hello ', 'world'])
  const rejected = h.state.requests.find((r) => r.id === 987 && r.error)
  assert.equal(rejected.error.code, -32601)
  const process = h.state.spawns[0]
  assert.equal(process.options.env.HOME, '/fixture/app-owned/agent-runtime')
  assert.equal(process.args.includes('features.shell_tool=false'), true)
  assert.equal(process.args.includes('features.code_mode_host=false'), true)
  assert.equal(process.args.includes('features.view_image=false'), true)
  assert.equal(process.args.includes('fixture-private-token'), false)
  assert.equal(process.options.env.OUTREACH_AI_TOKEN, 'fixture-private-token')
})
test('cancel terminates the app-owned process and preserves a clear cancellation error', async () => {
  const h = await harness('pending')
  const task = h.api.askAi('Hello')
  await new Promise((resolve) => setImmediate(resolve))
  h.api.cancelAi()
  await assert.rejects(task, /canceled or disconnected/)
  assert.ok(h.state.killed >= 1)
})
test('incomplete inference never appears as a successful answer or falls back to a billed API', async () => {
  const h = await harness('limit')
  await assert.rejects(h.api.askAi('Hello'), /did not complete/)
  assert.equal(h.state.spawns.length, 1)
})

test('every AI request uses GPT-6 Luna without model fallback', async () => {
  const h = await harness()
  await h.api.askAi('Synthetic prompt')
  assert.equal(h.state.requests.find((r) => r.method === 'thread/start').params.model, 'gpt-6-luna')
  assert.equal(h.state.spawns.length, 1)
})

test('credential loading reserves AI execution and cancellation prevents a late process launch', async () => {
  const h = await harness()
  let release
  h.state.credentialDelay = new Promise((resolve) => {
    release = resolve
  })
  const task = h.api.askAi('First task')
  const second = h.api.askAi('Second task').then(
    () => 'unexpected success',
    (e) => e.message
  )
  const admission = await Promise.race([
    second,
    new Promise((resolve) => setImmediate(() => resolve('still waiting for credentials')))
  ])
  h.api.cancelAi()
  release()
  const first = await task.then(
    () => 'unexpected success',
    (e) => e.message
  )
  await second
  assert.match(admission, /current AI task/)
  assert.match(first, /canceled/)
  assert.equal(h.state.spawns.length, 0)
  assert.equal(await h.api.askAi('New task'), 'Hello world')
})

test('matching reserves execution while credentials load and cancellation blocks all late network work', async () => {
  const h = await harness()
  let release
  h.state.credentialDelay = new Promise((resolve) => {
    release = resolve
  })
  const task = h.api.matchWithEvidence({})
  await assert.rejects(h.api.askAi('Another task'), /current AI task/)
  h.api.cancelAi()
  release()
  await assert.rejects(task, /canceled/)
  assert.equal(h.state.spawns.length, 0)
  assert.equal(await h.api.askAi('After cancellation'), 'Hello world')
})
