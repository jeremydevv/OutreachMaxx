import { emailSchema } from './draft-contract'
import type { RouterPrice, RouterRoute } from '../preload/spaces'

const root = 'https://openrouter.ai/api/v1'
const expired =
  'This OpenRouter model is unavailable. Choose a model in Settings or write manually.'
const catalogError = 'Couldn’t check OpenRouter models. Check your connection and try again.'
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const zero = (value: unknown): boolean =>
  value === 0 || (typeof value === 'string' && /^0(?:\.0+)?$/.test(value))
const namedFree = /^[a-z0-9][a-z0-9_.-]*\/[a-z0-9][a-z0-9_.-]*:free$/i
const namedPaid = /^(?!openrouter\/)[a-z0-9][a-z0-9_.-]*\/[a-z0-9][a-z0-9_.-]*$/i
const endpoint = /^[a-z0-9][a-z0-9_.-]*(?:\/[a-z0-9_.-]+)*$/i
function label(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    !!value.trim() &&
    value.length <= 140 &&
    !/[\p{Cc}\p{Cf}]/u.test(value)
  )
}

// The catalog reports USD per token. Routing ceilings use USD per million.
function perMillion(value: unknown): number | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return
  const raw = String(value)
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?(?:e-\d+)?$/i.test(raw)) return
  const [mantissa, exp = '0'] = raw.toLowerCase().split('e')
  const amount = Number(mantissa + 'e' + (Number(exp) + 6))
  return Number.isFinite(amount) && amount > 0 ? amount : undefined
}

// Only fixed-rate, text-only requests. No tools, media or explicit cache writes.
const unusedFees = new Set([
  'web_search',
  'audio',
  'audio_output',
  'image',
  'image_output',
  'image_token',
  'input_audio_cache',
  'input_cache_write',
  'input_cache_write_1h'
])
function paidPrice(pricing: Record<string, unknown>): RouterPrice | undefined {
  const input = perMillion(pricing.prompt),
    output = perMillion(pricing.completion)
  if (!input || !output) return
  for (const [k, v] of Object.entries(pricing)) {
    if (k === 'prompt' || k === 'completion' || k === 'discount' || unusedFees.has(k) || zero(v))
      continue
    const value = perMillion(v)
    if (k === 'input_cache_read' && value && value <= input) continue
    if (k === 'internal_reasoning' && value && value <= output) continue
    return
  }
  return { input, output }
}

export function samePrice(a?: RouterPrice, b?: RouterPrice): boolean {
  return (
    (a === undefined && b === undefined) ||
    (!!a && !!b && a.input === b.input && a.output === b.output)
  )
}

// Use the endpoint catalog. A model can be free on one host and paid on another,
// and an entry in the ZDR catalog can still allow retention for safety reviews.
export function routerRoutes(data: unknown): RouterRoute[] {
  if (!isObject(data) || !Array.isArray(data.data)) throw Error(catalogError)
  const routes = new Map<string, RouterRoute>()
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
      (!namedFree.test(model) && !namedPaid.test(model)) ||
      row.service_tier != null ||
      !label(tag) ||
      !endpoint.test(tag) ||
      !label(host) ||
      !label(name) ||
      (row.status !== 0 && !intermittent) ||
      row.safety_retention !== false ||
      !Array.isArray(params) ||
      !['structured_outputs', 'response_format', 'max_tokens'].every((p) => params.includes(p)) ||
      !isObject(pricing)
    )
      continue
    const free = namedFree.test(model)
    const price = free ? undefined : paidPrice(pricing)
    if (
      free
        ? !zero(pricing.prompt) ||
          !zero(pricing.completion) ||
          Object.entries(pricing).some(([key, value]) => key !== 'discount' && !zero(value))
        : !price
    )
      continue
    routes.set(model + '|' + tag, {
      model,
      endpoint: tag,
      label: name,
      host,
      ...(price ? { pricing: price } : {}),
      ...(intermittent ? { intermittent: true } : {})
    })
  }
  return [...routes.values()].sort(
    (a, b) =>
      Number(!!a.pricing) - Number(!!b.pricing) ||
      Number(!!a.intermittent) - Number(!!b.intermittent) ||
      a.label.localeCompare(b.label) ||
      a.endpoint.localeCompare(b.endpoint)
  )
}

export function freeRoutes(data: unknown): RouterRoute[] {
  return routerRoutes(data).filter((r) => !r.pricing)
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

export async function fetchRoutes(signal?: AbortSignal): Promise<RouterRoute[]> {
  try {
    const timeout = AbortSignal.timeout(15_000)
    const response = await fetch(root + '/endpoints/zdr', {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      cache: 'no-store',
      redirect: 'error'
    })
    if (!response.ok) throw Error()
    return routerRoutes(await readBounded(response, 12_000_000))
  } catch {
    signal?.throwIfAborted()
    throw Error(catalogError)
  }
}
let recent: { routes: RouterRoute[]; at: number } | undefined
export async function checkRoute(
  model: string,
  tag: string,
  signal: AbortSignal,
  refresh = false,
  approvedPrice?: RouterPrice
): Promise<RouterRoute> {
  signal.throwIfAborted()
  if (!(approvedPrice ? namedPaid : namedFree).test(model) || !endpoint.test(tag))
    throw Error(expired)
  if (approvedPrice || refresh || !recent || Date.now() - recent.at >= 60_000)
    recent = { routes: await fetchRoutes(signal), at: Date.now() }
  const route = recent.routes.find((r) => r.model === model && r.endpoint === tag)
  if (!route) throw Error(expired)
  if (!samePrice(approvedPrice, route.pricing))
    throw Error('OpenRouter pricing changed. Review the current rates before continuing.')
  return route
}

function issue(status: number): Error {
  if (status === 401) return Error('Reconnect OpenRouter in Settings to continue.')
  if (status === 404 || status === 503) return Error(expired)
  if (status === 429)
    return Error('OpenRouter reached a rate limit. Try the remaining contacts later.')
  if (status === 402) return Error('Check your OpenRouter credits or choose a free model.')
  if (status === 403)
    return Error('OpenRouter blocked this request. Check your account settings or write manually.')
  return Error('OpenRouter couldn’t finish this draft. Try again or write manually.')
}

export async function routerDraft(
  credential: string,
  selection: RouterRoute,
  input: { instructions: string; prompt: string },
  signal: AbortSignal
): Promise<string> {
  const route = await checkRoute(
    selection.model,
    selection.endpoint,
    signal,
    false,
    selection.pricing
  )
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
        max_price: {
          prompt: route.pricing?.input ?? 0,
          completion: route.pricing?.output ?? 0,
          request: 0
        }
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
    if (response.status === 429) {
      const data = await readBounded(response, 64000).catch(() => undefined)
      signal.throwIfAborted()
      if (
        isObject(data) &&
        isObject(data.error) &&
        isObject(data.error.metadata) &&
        data.error.metadata.limit_source === 'upstream_provider_shared_pool'
      ) {
        const retry = Number(response.headers.get('retry-after'))
        const when =
          Number.isInteger(retry) && retry > 0 && retry <= 300
            ? 'in ' + retry + (retry === 1 ? ' second' : ' seconds')
            : 'later'
        throw Error(route.host + ' is busy. Try again ' + when + ' or switch models.')
      }
    }
    throw issue(response.status)
  }
  const data = await readBounded(response, 512_000).catch(() => {
    signal.throwIfAborted()
    throw issue(0)
  })
  if (!isObject(data)) throw issue(0)
  if (isObject(data.error)) throw issue(Number(data.error.code))
  if (
    !route.pricing &&
    isObject(data.usage) &&
    data.usage.cost !== undefined &&
    !zero(data.usage.cost)
  )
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
