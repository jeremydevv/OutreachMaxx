import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
async function harness(provider = 'chatgpt') {
  const built = await build({
    stdin: {
      contents:
        "export * from './src/main/matching-runtime';export {prepareMatch} from './src/main/matching-contract'",
      resolveDir: process.cwd()
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    plugins: [
      {
        name: 'fixture-credential',
        setup(b) {
          b.onResolve({ filter: /^\.\/ai-service$/ }, () => ({
            path: 'credential',
            namespace: 'fixture'
          }))
          b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents: `export async function activeCredential(){return {provider:${JSON.stringify(provider)},credential:'fixture-token'}}`
          }))
        }
      }
    ]
  })
  const api = await import(
    'data:text/javascript;base64,' +
      Buffer.from(built.outputFiles[0].text + '\n//' + Math.random()).toString('base64')
  )
  const state = {
    profile: {
      name: 'Fictional',
      education: 'High school',
      school: 'Fixture',
      location: '',
      availability: '',
      interests: ['Urban runoff']
    },
    projects: [{ id: 'p', name: 'Water', goal: 'Study water flow' }],
    contextFacts: []
  }
  const people = ['a', 'b'].map((id) => ({
    id,
    projectId: 'p',
    name: 'Fictional ' + id,
    institution: 'Test University',
    email: id + '@example.test',
    sourceUrl: 'https://example.test/' + id,
    sourceExcerpt: 'Urban hydrology. Study area ' + id + '.',
    summary: 'Water',
    verified: true,
    eligibility: 'Not confirmed'
  }))
  return { ...api, input: api.prepareMatch(state, people, 'p') }
}
function streamReply(
  options,
  { invalid = false, keepOpen = false, model = 'gpt-6-luna', onCancel = () => {} } = {}
) {
  const body = JSON.parse(options.body),
    ids = body.text.format.schema.properties.scores?.required
  const raw = invalid
    ? '{}'
    : !ids
      ? JSON.stringify({ intent: 'specific', topics: ['Urban runoff'] })
      : JSON.stringify({
          scores: Object.fromEntries(ids.map((id) => [id, '90,0,0,1']))
        })
  const events = [
    { type: 'response.output_text.delta', delta: raw },
    {
      type: 'response.completed',
      response: {
        status: 'completed',
        model,
        usage: {
          input_tokens: 500,
          output_tokens: 50,
          input_tokens_details: { cached_tokens: 0 },
          output_tokens_details: { reasoning_tokens: 0 }
        }
      }
    }
  ]
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const event of events)
          controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n'))
        if (!keepOpen) controller.close()
      },
      cancel() {
        onCancel()
      }
    }),
    { status: 200 }
  )
}
test('matching uses only fixed Luna on the selected connection and finishes at completion before an open stream closes', async () => {
  const h = await harness(),
    requests = [],
    metrics = []
  let cancelled = 0
  const result = await Promise.race([
    h.runEvidenceMatch(
      h.input,
      async (url, options) => {
        requests.push({ url, options })
        return streamReply(options, {
          keepOpen: true,
          onCancel() {
            cancelled++
          }
        })
      },
      (m) => metrics.push(m)
    ),
    new Promise((_, reject) => {
      const t = setTimeout(() => {
        h.cancelMatching()
        reject(Error('Waited for stream close'))
      }, 300)
      t.unref()
    })
  ])
  assert.equal(result.length, 2)
  assert.equal(requests.length, 3)
  assert.equal(cancelled, 3)
  assert.equal(h.matchingActive(), false)
  for (const { url, options } of requests) {
    assert.equal(url, 'https://api.openai.com/v1/responses')
    const body = JSON.parse(options.body)
    assert.equal(body.model, 'gpt-6-luna')
    assert.equal(body.store, false)
    assert.equal(body.tools, undefined)
    assert.equal(body.text.format.strict, true)
  }
  assert.equal(metrics.length, 3)
  assert.deepEqual(metrics.find((m) => m.stage === 'focus').decision, {
    intent: 'specific',
    focus: 0
  })
  assert.ok(metrics.every((m) => m.success && m.usage.input === 500))
})
test('invalid evidence retries once per batch and records unsuccessful attempt usage', async () => {
  const h = await harness(),
    counts = new Map(),
    metrics = []
  const rows = await h.runEvidenceMatch(
    h.input,
    async (_url, options) => {
      const ids = JSON.parse(options.body).text.format.schema.properties.scores?.required
      if (!ids) return streamReply(options)
      const id = ids[0]
      counts.set(id, (counts.get(id) || 0) + 1)
      return streamReply(options, { invalid: counts.get(id) === 1 })
    },
    (m) => metrics.push(m)
  )
  assert.equal(rows.length, 2)
  assert.deepEqual([...counts.values()], [2, 2])
  assert.equal(metrics.filter((m) => !m.success).length, 2)
  assert.equal(
    metrics.reduce((n, m) => n + m.usage.input, 0),
    2500
  )
})
test('authorization failure never retries or switches providers', async () => {
  const h = await harness()
  let calls = 0
  await assert.rejects(
    h.runEvidenceMatch(h.input, async () => {
      calls++
      return new Response('', { status: 403 })
    }),
    /Renew your selected AI connection/
  )
  assert.equal(calls, 1)
  assert.equal(h.matchingActive(), false)
  const wrong = await harness('anthropic')
  await assert.rejects(
    wrong.runEvidenceMatch(wrong.input, async () => {
      throw Error('Should not call a different provider')
    }),
    /No alternative provider/
  )
})
test('cancellation aborts all matching requests and clears busy state after they settle', async () => {
  const h = await harness()
  let started = 0
  const task = h.runEvidenceMatch(h.input, async (_url, options) => {
    started++
    if (JSON.parse(options.body).text.format.name === 'student_research_focus')
      return streamReply(options)
    return new Response(
      new ReadableStream({
        start(controller) {
          options.signal.addEventListener('abort', () => controller.error(options.signal.reason), {
            once: true
          })
        }
      }),
      { status: 200 }
    )
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(started, 3)
  assert.equal(h.matchingActive(), true)
  await assert.rejects(h.runEvidenceMatch(h.input), /Wait for the current matching task/)
  h.cancelMatching()
  await assert.rejects(task, /canceled/)
  assert.equal(h.matchingActive(), false)
})
test('a different response model is rejected without accepting results or falling back', async () => {
  const h = await harness()
  let calls = 0
  await assert.rejects(
    h.runEvidenceMatch(h.input, async (_url, options) => {
      calls++
      return streamReply(options, { model: 'different-model' })
    }),
    /different model/
  )
  assert.equal(calls, 1)
  assert.equal(h.matchingActive(), false)
})

test('one student-only focus decision governs all score batches and conflicting batch intent is retried', async () => {
  const h = await harness()
  let focusCalls = 0,
    scoreCalls = 0
  const rows = await h.runEvidenceMatch(h.input, async (_url, options) => {
    const body = JSON.parse(options.body)
    if (body.text.format.name === 'student_research_focus') {
      focusCalls++
      assert.ok(!body.input[0].content.includes('Test University'))
      assert.ok(!body.input[0].content.includes('Urban hydrology.'))
      return new Response(
        'data: ' +
          JSON.stringify({
            type: 'response.output_text.delta',
            delta: JSON.stringify({ intent: 'specific', topics: ['Urban runoff'] })
          }) +
          '\n\ndata: ' +
          JSON.stringify({
            type: 'response.completed',
            response: { status: 'completed', model: 'gpt-6-luna' }
          }) +
          '\n\n'
      )
    }
    assert.equal(focusCalls, 1, 'Scoring must wait for the shared focus decision')
    assert.deepEqual(Object.keys(body.text.format.schema.properties), ['scores'])
    scoreCalls++
    if (scoreCalls === 1) {
      const ids = body.text.format.schema.properties.scores?.required
      const raw = JSON.stringify({
        intent: 'exploring',
        focus: -1,
        scores: Object.fromEntries(ids.map((id) => [id, '0,-1,-1,0']))
      })
      return new Response(
        'data: ' +
          JSON.stringify({ type: 'response.output_text.delta', delta: raw }) +
          '\n\ndata: ' +
          JSON.stringify({
            type: 'response.completed',
            response: { status: 'completed', model: 'gpt-6-luna' }
          }) +
          '\n\n'
      )
    }
    return streamReply(options)
  })
  assert.equal(focusCalls, 1)
  assert.equal(scoreCalls, 3)
  assert.equal(rows.length, 2)
  assert.ok(rows.every((row) => row.score === 90))
})

test('an exploratory decision produces all zero fits without scoring faculty', async () => {
  const h = await harness()
  let calls = 0
  const rows = await h.runEvidenceMatch(h.input, async (_url, options) => {
    calls++
    assert.equal(JSON.parse(options.body).text.format.name, 'student_research_focus')
    return new Response(
      'data: ' +
        JSON.stringify({
          type: 'response.output_text.delta',
          delta: JSON.stringify({ intent: 'exploring', topics: [] })
        }) +
        '\n\ndata: ' +
        JSON.stringify({
          type: 'response.completed',
          response: { status: 'completed', model: 'gpt-6-luna' }
        }) +
        '\n\n'
    )
  })
  assert.equal(calls, 1)
  assert.ok(rows.every((row) => row.score === 0 && !row.selected))
})

test('fifty candidates use three complete-cohort score batches after one shared focus request', async () => {
  const h = await harness()
  const originals = h.input.candidates.map((c) => c.person)
  const state = {
    profile: {
      name: 'Fictional',
      education: 'High school',
      school: '',
      location: '',
      availability: '',
      interests: ['Urban runoff']
    },
    projects: [{ id: 'p', goal: 'Study water flow' }],
    contextFacts: []
  }
  const people = Array.from({ length: 50 }, (_, i) => ({
    ...originals[0],
    id: 'person-' + i,
    name: 'Faculty ' + i,
    email: 'p' + i + '@example.test',
    sourceUrl: 'https://example.test/p' + i,
    sourceExcerpt: 'Urban hydrology study area ' + i + '.'
  }))
  const input = h.prepareMatch(state, people, 'p'),
    sizes = []
  const rows = await h.runEvidenceMatch(input, async (_url, options) => {
    const body = JSON.parse(options.body)
    if (body.text.format.name === 'grounded_faculty_fit') {
      sizes.push(body.text.format.schema.properties.scores.required.length)
      const wire = JSON.parse(
        body.input[0].content.split('Context: ')[1].split('. Requested IDs: ')[0]
      )
      assert.equal(wire.faculty.length, 50)
    }
    return streamReply(options)
  })
  assert.equal(rows.length, 50)
  assert.deepEqual(
    sizes.sort((a, b) => a - b),
    [16, 17, 17]
  )
})

test('identical faculty evidence is evaluated once and still returns all fifty distinct real profile IDs', async () => {
  const h = await harness(),
    person = h.input.candidates[0].person
  const state = {
    profile: {
      name: 'Fictional',
      education: 'High school',
      school: '',
      location: '',
      availability: '',
      interests: ['Urban runoff']
    },
    projects: [{ id: 'p', goal: 'Study water flow' }],
    contextFacts: []
  }
  const people = Array.from({ length: 50 }, (_, i) => ({
    ...person,
    id: 'person-' + i,
    name: 'Faculty ' + i,
    email: 'p' + i + '@example.test',
    sourceUrl: 'https://example.test/p' + i
  }))
  const input = h.prepareMatch(state, people, 'p')
  let scoreRequests = 0
  const rows = await h.runEvidenceMatch(input, async (_url, options) => {
    const body = JSON.parse(options.body)
    if (body.text.format.name === 'grounded_faculty_fit') {
      scoreRequests++
      assert.equal(body.text.format.schema.properties.scores.required.length, 1)
    }
    return streamReply(options)
  })
  assert.equal(scoreRequests, 1)
  assert.equal(rows.length, 50)
  assert.deepEqual(new Set(rows.map((r) => r.id)), new Set(people.map((p) => p.id)))
  assert.equal(new Set(rows.map((r) => r.score)).size, 1)
  assert.equal(rows.filter((r) => r.selected).length, 3)
})
