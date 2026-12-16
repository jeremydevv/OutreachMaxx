import type { ApiProvider, ModelOption } from '../preload/api'

export type ConnectedProvider = ApiProvider | 'chatgpt'
type Fetcher = typeof fetch

const endpoints: Record<ConnectedProvider, string> = {
  chatgpt: 'https://api.openai.com/v1',
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  openrouter: 'https://openrouter.ai/api/v1'
}

function headers(provider: ConnectedProvider, credential: string): Record<string, string> {
  return provider === 'anthropic'
    ? { 'x-api-key': credential, 'anthropic-version': '2023-06-01' }
    : { Authorization: `Bearer ${credential}` }
}

function failureMessage(status: number): string {
  if (status === 401 || status === 403)
    return 'This connection needs to be renewed. Change your AI connection and try again.'
  if (status === 429) return 'The provider is limiting requests right now. Try again later.'
  return 'The provider could not complete the request. Try again later.'
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  if (!response.ok) throw new Error(failureMessage(response.status))
  const data: unknown = await response.json()
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new Error('The provider returned an unexpected response.')
  return data as Record<string, unknown>
}

export async function listProviderModels(
  provider: ConnectedProvider,
  credential: string,
  fetcher: Fetcher = fetch
): Promise<ModelOption[]> {
  const path = provider === 'anthropic' ? '/models?limit=100' : '/models'
  const response = await fetcher(`${endpoints[provider]}${path}`, {
    headers: headers(provider, credential),
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
    cache: 'no-store'
  })
  const data = await readJson(response)
  const raw = provider === 'chatgpt' ? data.models : data.data
  if (!Array.isArray(raw)) throw new Error('The provider did not return a model list.')
  const models = raw.flatMap((item): ModelOption[] => {
    if (!item || typeof item !== 'object') return []
    const model = item as Record<string, unknown>
    if (provider === 'chatgpt' && model.visibility !== 'list') return []
    const id = provider === 'chatgpt' ? model.slug : model.id
    if (typeof id !== 'string' || !id || id.length > 200) return []
    if (provider === 'openai' && !/^(gpt-|o\d)/.test(id)) return []
    if (
      provider === 'openai' &&
      /(audio|realtime|transcri|tts|image|embedding|moderation|search|computer)/i.test(id)
    )
      return []
    const label =
      provider === 'chatgpt'
        ? model.display_name
        : provider === 'anthropic'
          ? model.display_name
          : model.name
    return [{ id, label: typeof label === 'string' && label.length < 200 ? label : id }]
  })
  return models.slice(0, 3000)
}

function outputFromResponse(response: Record<string, unknown>): string {
  if (!Array.isArray(response.output)) return ''
  return response.output
    .flatMap((item): string[] => {
      if (!item || typeof item !== 'object') return []
      const content = (item as Record<string, unknown>).content
      if (!Array.isArray(content)) return []
      return content.flatMap((part): string[] => {
        if (!part || typeof part !== 'object') return []
        const text = (part as Record<string, unknown>).text
        return typeof text === 'string' ? [text] : []
      })
    })
    .join('')
}

async function readResponsesStream(response: Response): Promise<string> {
  if (!response.ok) throw new Error(failureMessage(response.status))
  if (!response.body) throw new Error('The provider returned no response stream.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let output = ''
  let completed = false
  let bytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > 2_000_000) throw new Error('The provider response was too large.')
      buffer += decoder.decode(value, { stream: true })
      buffer = buffer.replace(/\r\n/g, '\n')
      let boundary: number
      while ((boundary = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        const data = block
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n')
        if (!data || data === '[DONE]') continue
        let event: Record<string, unknown>
        try {
          event = JSON.parse(data) as Record<string, unknown>
        } catch {
          throw new Error('The provider returned an invalid response stream.')
        }
        if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') {
          output += event.delta
          if (output.length > 100_000) throw new Error('The provider response was too large.')
        } else if (event.type === 'response.completed') {
          completed = true
          if (!output && event.response && typeof event.response === 'object')
            output = outputFromResponse(event.response as Record<string, unknown>)
        } else if (
          event.type === 'response.failed' ||
          event.type === 'response.incomplete' ||
          event.type === 'error'
        ) {
          throw new Error('The provider did not finish the response. Try again.')
        }
      }
    }
  } finally {
    reader.releaseLock()
  }
  if (!completed) throw new Error('The response stopped before it finished. Try again.')
  return output.trim() || '(The model returned no text.)'
}

export async function runProviderPrompt(
  provider: ConnectedProvider,
  credential: string,
  model: string,
  prompt: string,
  fetcher: Fetcher = fetch,
  research = false,
  signal?: AbortSignal,
  schema?: Record<string, unknown>,
  source: 'manual' | 'workspace' = 'manual'
): Promise<string> {
  // A user-selected document batch can include five 18,000-character excerpts.
  // Keep the smaller limit for free-form prompts submitted over IPC.
  if (source === 'workspace' && prompt.length > 128_000)
    throw Error('Choose fewer documents or shorten the draft and try again.')
  if (
    !model ||
    model.length > 200 ||
    !prompt.trim() ||
    (source !== 'workspace' && prompt.length > 10_000)
  )
    throw new Error('Enter a prompt and choose a model.')
  if (research && provider !== 'chatgpt' && provider !== 'openai')
    throw new Error(
      'Web research needs ChatGPT or OpenAI. You can also add a professor from a university page.'
    )
  const base = endpoints[provider]
  const requestHeaders = { ...headers(provider, credential), 'Content-Type': 'application/json' }
  const common = {
    method: 'POST',
    headers: requestHeaders,
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(90000)])
      : AbortSignal.timeout(90000),
    redirect: 'error' as const,
    cache: 'no-store' as const
  }
  if (provider === 'chatgpt' || provider === 'openai') {
    const response = await fetcher(`${base}/responses`, {
      ...common,
      body: JSON.stringify({
        model,
        input: [{ role: 'user', content: prompt }],
        store: false,
        stream: true,
        ...(schema
          ? {
              text: {
                format: { type: 'json_schema', name: 'outreach_email', strict: true, schema }
              }
            }
          : {}),
        ...(research ? { tools: [{ type: 'web_search' }], tool_choice: 'required' } : {})
      })
    })
    return readResponsesStream(response)
  }
  if (provider === 'anthropic') {
    const response = await fetcher(`${base}/messages`, {
      ...common,
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        messages: [{ role: 'user', content: prompt }]
      })
    })
    const data = await readJson(response)
    const parts = Array.isArray(data.content) ? data.content : []
    const text = parts
      .flatMap((part): string[] =>
        part && typeof part === 'object' && typeof part.text === 'string' ? [part.text] : []
      )
      .join('')
    return text.trim() || '(The model returned no text.)'
  }
  const response = await fetcher(`${base}/chat/completions`, {
    ...common,
    body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], stream: false })
  })
  const data = await readJson(response)
  const choice = Array.isArray(data.choices) ? data.choices[0] : undefined
  const text =
    choice && typeof choice === 'object' && choice.message && typeof choice.message === 'object'
      ? choice.message.content
      : undefined
  return typeof text === 'string' && text.trim() ? text.trim() : '(The model returned no text.)'
}
