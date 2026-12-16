// Installed only in the isolated desktop test process. No provider is contacted.
import { readFileSync, writeFileSync } from 'node:fs'
const read = () => JSON.parse(readFileSync(process.env.OUTREACH_TEST_STATE, 'utf8'))
const write = (state) => writeFileSync(process.env.OUTREACH_TEST_STATE, JSON.stringify(state))
const names = ['Ari Widget', 'Bea Test']
const drafts = [
  {
    subject: 'A question about water sampling',
    body: 'The river samples in your local watershed project caught my attention. I am curious about how rainfall affects your measurements.\n\nI would be glad to help organize field observations this spring. Could we discuss the sampling calendar?'
  },
  {
    subject: 'Connecting memory and attention',
    body: 'I am curious how your attention experiments distinguish recall from recognition. I have been exploring the relationship between sleep and adolescent memory.\n\nWould you be open to sharing how a beginning researcher could contribute to the next study?'
  }
]
const loopbackFetch = globalThis.fetch
globalThis.fetch = async (input, init = {}) => {
  const u = new URL(input)
  if (
    u.origin === 'https://dev.outreachmaxx.org' &&
    u.pathname === '/api/auth/desktop/me' &&
    new Headers(init.headers).get('authorization') === 'Bearer ' + 'A'.repeat(43)
  )
    return Response.json({ account: { email: 'member-a@example.invalid' } })
  const port = Number(process.env.OUTREACH_DIRECTORY_FIXTURE)
  if (
    port &&
    u.origin === 'https://dev.outreachmaxx.org' &&
    u.pathname.startsWith('/api/directory/')
  ) {
    if (new Headers(init.headers).get('authorization') !== 'Bearer ' + 'A'.repeat(43))
      throw Error('Unexpected test member')
    return loopbackFetch('http://127.0.0.1:' + port + u.pathname, init)
  }
  const state = read()
  if (u.origin === 'https://openrouter.ai') {
    const auth = new Headers(init.headers).get('authorization')
    const model = 'fixture/letter:free'
    const tag = 'fixture/us'
    if (init.redirect !== 'error') throw Error('Unexpected redirect mode')
    if (u.pathname === '/api/v1/endpoints/zdr' && !auth)
      return Response.json({
        data: state.routerUnavailable
          ? []
          : [
              {
                model_id: model,
                tag,
                provider_name: state.routerHost || 'Example',
                model_name: 'Letter',
                status: 0,
                safety_retention: false,
                supported_parameters: ['structured_outputs', 'response_format', 'max_tokens'],
                pricing: { prompt: '0', completion: '0' }
              },
              ...['US', 'EU'].map((region, n) => ({
                model_id: 'fixture/premium',
                tag: 'example/' + region.toLowerCase(),
                provider_name: 'Example ' + region,
                model_name: 'Premium',
                status: 0,
                safety_retention: false,
                supported_parameters: ['structured_outputs', 'response_format', 'max_tokens'],
                pricing: { prompt: n ? '0.000001' : '0.000002', completion: '0.000008' }
              }))
            ]
      })
    if (auth !== 'Bearer fixture-router') return new Response(null, { status: 401 })
    if (u.pathname === '/api/v1/key') return Response.json({ data: { usage: 0 } })
    if (u.pathname !== '/api/v1/chat/completions') throw Error('Unknown endpoint')
    const { provider: p, model: requested, messages, response_format } = JSON.parse(init.body)
    if (
      requested !== model ||
      p.only.join(',') !== tag ||
      p.allow_fallbacks !== false ||
      !p.zdr ||
      !p.require_parameters ||
      p.data_collection !== 'deny' ||
      p.max_price.request !== 0 ||
      p.max_price.prompt !== 0 ||
      p.max_price.completion !== 0 ||
      response_format.type !== 'json_schema' ||
      init.body.includes('SECRET-PRIVATE') ||
      messages.length !== 2 ||
      messages[0].role !== 'system' ||
      !messages[1].content.includes('vehicles')
    )
      throw Error('Unexpected free model request')
    write({ ...state, routerCalls: (state.routerCalls || 0) + 1 })
    return Response.json({
      usage: { cost: 0 },
      choices: [
        {
          finish_reason: 'stop',
          message: {
            content: JSON.stringify({
              subject: 'Vehicle traffic',
              body: 'I am interested in your work on vehicles in the city. Could I help count vehicles on local streets?'
            })
          }
        }
      ]
    })
  }
  const anth = u.hostname === 'api.anthropic.com'
  if (anth || u.hostname === 'api.openai.com') {
    if (init.redirect !== 'error') throw Error('Unexpected redirect handling')
    const h = new Headers(init.headers)
    const credential = h.get(anth ? 'x-api-key' : 'authorization')
    if (credential !== (anth ? 'fixture-claude' : 'Bearer fixture-openai'))
      return new Response(null, { status: 401 })
    if (u.pathname === '/v1/models')
      return Response.json({ data: [{ id: anth ? 'claude-sonnet-4-6' : 'gpt-5-mini' }] })
    const body = JSON.parse(init.body)
    const prompt = (body.input || body.messages)[0].content
    if (
      !prompt.includes('Write one brief') ||
      prompt.includes('@') ||
      prompt.includes('SECRET-PRIVATE')
    )
      throw Error('Unexpected content in generation request')
    const index = names.findIndex((name) => prompt.includes(name))
    if (index < 0) throw Error('Missing audience')
    const dt = state.reuse || index === 0 ? 0 : 1
    const text = JSON.stringify(
      state.fresh
        ? {
            subject: 'A summer memory project',
            body: 'Your work on memory made me curious about delayed recall. I would like to explore how testing intervals change student performance. Could a student contribute over the summer?'
          }
        : drafts[dt]
    )
    const calls = state.calls || []
    write({ ...state, calls: [...calls, { model: body.model, index }] })
    if (anth && u.pathname === '/v1/messages')
      return Response.json({ content: [{ type: 'text', text }] })
    if (!anth && u.pathname === '/v1/responses' && body.store === false && body.stream)
      return new Response(
        'data: ' +
          JSON.stringify({ type: 'response.output_text.delta', delta: text }) +
          '\n\ndata: ' +
          JSON.stringify({ type: 'response.completed' }) +
          '\n\n',
        { headers: { 'content-type': 'text/event-stream' } }
      )
  }
  if (u.hostname === 'boards-api.greenhouse.io' && !u.pathname.includes('/figma/'))
    return Response.json({ jobs: [] })
  if (u.hostname === 'boards-api.greenhouse.io')
    return Response.json({
      jobs: [
        {
          title: 'Software engineering intern',
          location: { name: 'Florida' },
          absolute_url: 'https://job-boards.greenhouse.io/figma/jobs/321',
          content: 'Internship in software engineering'
        }
      ]
    })
  if (u.hostname === 'api.ashbyhq.com') return Response.json({ jobs: [] })
  throw Error('Network is disabled for the connected journey.')
}
