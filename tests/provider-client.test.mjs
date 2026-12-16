import assert from 'node:assert/strict'
import { test } from 'node:test'
import { listProviderModels, runProviderPrompt } from '../src/main/provider-client.ts'

test('ChatGPT catalog shows only visible models and keeps credentials in the request header', async () => {
  const models = await listProviderModels('chatgpt', 'fake-token', async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/models')
    assert.equal(init.headers.Authorization, 'Bearer fake-token')
    return Response.json({
      models: [
        { slug: 'gpt-6-luna', display_name: 'GPT-6 Luna', visibility: 'list' },
        { slug: 'internal', display_name: 'Internal', visibility: 'hidden' }
      ]
    })
  })
  assert.deepEqual(models, [{ id: 'gpt-6-luna', label: 'GPT-6 Luna' }])
})

test('OpenAI Responses request is private and only succeeds on response.completed', async () => {
  const chunks = [
    'data: {"type":"response.output_text.delta","delta":"Hello"}\n\n',
    'data: {"type":"response.output_text.delta","delta":" world"}\n\n',
    'data: {"type":"response.completed","response":{}}\n\n'
  ]
  const answer = await runProviderPrompt(
    'openai',
    'fake-key',
    'gpt-test',
    'Say hello',
    async (url, init) => {
      assert.equal(url, 'https://api.openai.com/v1/responses')
      assert.equal(init.headers.Authorization, 'Bearer fake-key')
      assert.deepEqual(JSON.parse(init.body), {
        model: 'gpt-test',
        input: [{ role: 'user', content: 'Say hello' }],
        store: false,
        stream: true
      })
      return new Response(
        new ReadableStream({
          start(controller) {
            for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk))
            controller.close()
          }
        })
      )
    }
  )
  assert.equal(answer, 'Hello world')
})

test('an interrupted Responses stream is not reported as a successful answer', async () => {
  await assert.rejects(
    runProviderPrompt(
      'chatgpt',
      'fake-token',
      'gpt-test',
      'Hello',
      async () => new Response('data: {"type":"response.output_text.delta","delta":"partial"}\n\n')
    ),
    /stopped before it finished/
  )
})

test('Claude and OpenRouter send to their own endpoints without exposing keys to the renderer', async () => {
  const claude = await runProviderPrompt(
    'anthropic',
    'fake-claude',
    'claude-test',
    'Hello',
    async (url, init) => {
      assert.equal(url, 'https://api.anthropic.com/v1/messages')
      assert.equal(init.headers['x-api-key'], 'fake-claude')
      assert.equal(JSON.parse(init.body).messages[0].content, 'Hello')
      return Response.json({ content: [{ type: 'text', text: 'Claude reply' }] })
    }
  )
  assert.equal(claude, 'Claude reply')
  const openrouter = await runProviderPrompt(
    'openrouter',
    'fake-router',
    'router/test',
    'Hello',
    async (url, init) => {
      assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions')
      assert.equal(init.headers.Authorization, 'Bearer fake-router')
      return Response.json({ choices: [{ message: { content: 'Router reply' } }] })
    }
  )
  assert.equal(openrouter, 'Router reply')
})

test('authentication errors have a reconnect path and do not include response bodies', async () => {
  await assert.rejects(
    listProviderModels(
      'openrouter',
      'fake-router',
      async () => new Response('private provider detail', { status: 401 })
    ),
    (error) =>
      error.message.includes('renewed') && !error.message.includes('private provider detail')
  )
})

test('canceling an OpenAI task aborts the pending provider request', async () => {
  const controller = new AbortController()
  const task = runProviderPrompt(
    'openai',
    'fixture-token',
    'gpt-6-luna',
    'Synthetic prompt',
    async (_url, init) => {
      assert.equal(init.signal.aborted, false)
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true })
      })
    },
    false,
    controller.signal
  )
  controller.abort(new Error('Synthetic cancellation'))
  await assert.rejects(task, /Synthetic cancellation/)
})
