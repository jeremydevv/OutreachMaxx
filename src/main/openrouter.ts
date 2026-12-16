import { emailSchema } from './draft-contract'
import type { FreeRoute } from '../preload/spaces'

const root = 'https://openrouter.ai/api/v1'
const expired = 'This free model is unavailable. Choose a model in Settings or write manually.'
const catalogError = 'Couldn’t check free OpenRouter models. Check your connection and try again.'
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const zero = (value: unknown): boolean =>
  value === 0 || (typeof value === 'string' && /^0(?:\.0+)?$/.test(value))
const namedFree = /^[a-z0-9][a-z0-9_.-]*\/[a-z0-9][a-z0-9_.-]*:free$/i
const endpoint = /^[a-z0-9][a-z0-9_.-]*(?:\/[a-z0-9_.-]+)*$/i
function label(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    !!value.trim() &&
    value.length <= 140 &&
    !/[\p{Cc}\p{Cf}]/u.test(value)
  )
}

// Use the endpoint catalog. A model can be free on one host and paid on another,
// and an entry in the ZDR catalog can still allow retention for safety reviews.
export function freeRoutes(data: unknown): FreeRoute[] {
  if (!isObject(data) || !Array.isArray(data.data)) throw Error(catalogError)
  const routes = new Map<string, FreeRoute>()
  for (const row of data.data) {
    if (!isObject(row)) continue
    const {
      model_id: model,
      tag,
      model_name: name,
      provider_name: host,
      pricing,
      supported_parameters: params
    } = row
    // Status -2 also appears on endpoints with successful requests in the
    // last five minutes. Offer an explicit attempt only with a recent signal.
    // The provider still decides whether the named endpoint is routable.
    const intermittent =
      row.status === -2 &&
      typeof row.uptime_last_5m === 'number' &&
      row.uptime_last_5m > 0 &&
      row.uptime_last_5m <= 100
    if (
      !label(model) ||
      !namedFree.test(model) ||
      !label(tag) ||
      !endpoint.test(tag) ||
      !label(host) ||
      !label(name) ||
      (row.status !== 0 && !intermittent) ||
      row.safety_retention !== false ||
      !Array.isArray(params) ||
      !['structured_outputs', 'response_format', 'max_tokens'].every((p) => params.includes(p)) ||
      !isObject(pricing) ||
      !zero(pricing.prompt) ||
      !zero(pricing.completion) ||
      Object.entries(pricing).some(([key, price]) => key !== 'discount' && !zero(price))
    )
      continue
    routes.set(model + '|' + tag, {
      model,
      endpoint: tag,
      label: name,
      host,
      ...(intermittent ? { intermittent: true } : {})
    })
  }
  return [...routes.values()].sort(
    (a, b) =>
      Number(!!a.intermittent) - Number(!!b.intermittent) ||
      a.label.localeCompare(b.label) ||
      a.endpoint.localeCompare(b.endpoint)
  )
}

async function readBounded(response: Response, limit: number): Promise<unknown> {
  if (!response.body || Number(response.headers.get('content-length')) > limit) throw Error()
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > limit) {
        await reader.cancel()
        throw Error()
      }
      chunks.push(value)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } finally {
    reader.releaseLock()
  }
}

export async function fetchRoutes(signal?: AbortSignal): Promise<FreeRoute[]> {
  try {
    const timeout = AbortSignal.timeout(15_000)
    const response = await fetch(root + '/endpoints/zdr', {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      cache: 'no-store',
      redirect: 'error'
    })
    if (!response.ok) throw Error()
    return freeRoutes(await readBounded(response, 12_000_000))
  } catch {
    signal?.throwIfAborted()
    throw Error(catalogError)
  }
}
let recent: { routes: FreeRoute[]; at: number } | undefined
export async function checkRoute(
  model: string,
  tag: string,
  signal: AbortSignal,
  refresh = false
): Promise<FreeRoute> {
  signal.throwIfAborted()
  if (!namedFree.test(model) || !endpoint.test(tag)) throw Error(expired)
  if (refresh || !recent || Date.now() - recent.at >= 60_000)
    recent = { routes: await fetchRoutes(signal), at: Date.now() }
  const route = recent.routes.find((r) => r.model === model && r.endpoint === tag)
  if (!route) throw Error(expired)
  return route
}

function issue(status: number): Error {
  if (status === 401) return Error('Reconnect OpenRouter in Settings to continue.')
  if (status === 404 || status === 503) return Error(expired)
  if (status === 429)
    return Error('OpenRouter reached a rate limit. Try the remaining contacts later.')
  if (status === 402 || status === 403)
    return Error(
      'OpenRouter blocked this free request. Check your account settings or write manually.'
    )
  return Error('OpenRouter couldn’t finish this draft. Try again or write manually.')
}

export async function routerDraft(
  credential: string,
  selection: FreeRoute,
  input: { instructions: string; prompt: string },
  signal: AbortSignal
): Promise<string> {
  const route = await checkRoute(selection.model, selection.endpoint, signal)
  if (route.host !== selection.host) throw Error(expired)
  signal.throwIfAborted()
  const response = await fetch(root + '/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json' },
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]),
    body: JSON.stringify({
      model: route.model,
      provider: {
        only: [route.endpoint],
        allow_fallbacks: false,
        require_parameters: true,
        data_collection: 'deny',
        zdr: true,
        max_price: { prompt: 0, completion: 0, request: 0 }
      },
      messages: [
        { role: 'system', content: input.instructions },
        { role: 'user', content: input.prompt }
      ],
      stream: false,
      max_tokens: 2048,
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'outreach_email', strict: true, schema: emailSchema }
      }
    })
  }).catch(() => {
    signal.throwIfAborted()
    throw issue(0)
  })
  if (!response.ok) {
    if (response.status === 404 || response.status === 503) recent = undefined
    throw issue(response.status)
  }
  const data = await readBounded(response, 512_000).catch(() => {
    signal.throwIfAborted()
    throw issue(0)
  })
  if (!isObject(data)) throw issue(0)
  if (isObject(data.error)) throw issue(Number(data.error.code))
  if (isObject(data.usage) && data.usage.cost !== undefined && !zero(data.usage.cost))
    throw Error(
      'OpenRouter reported an unexpected charge. Check your OpenRouter activity before continuing.'
    )
  const choice = Array.isArray(data.choices) && data.choices[0]
  if (
    !isObject(choice) ||
    choice.finish_reason !== 'stop' ||
    !isObject(choice.message) ||
    choice.message.refusal ||
    typeof choice.message.content !== 'string' ||
    !choice.message.content.trim()
  )
    throw issue(0)
  return choice.message.content
}
