import { readCredentials, updateCredentials, type ChatGPTCredential } from './credentials'
import { runProviderPrompt, type ConnectedProvider } from './provider-client'

const refreshEndpoint = 'https://auth.openai.com/api/accounts/oauth/token'
const refreshes = new Map<string, Promise<string>>()

async function refreshChatGPT(saved: ChatGPTCredential): Promise<string> {
  const existing = refreshes.get(saved.clientId)
  if (existing) return existing
  const operation = (async () => {
    const response = await fetch(refreshEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: saved.clientId,
        refresh_token: saved.refreshToken,
        resource: 'https://api.openai.com/v1'
      }),
      signal: AbortSignal.timeout(15000),
      redirect: 'error',
      cache: 'no-store'
    })
    if (!response.ok)
      throw new Error('ChatGPT needs to be connected again. Change your AI connection to renew it.')
    const data: unknown = await response.json()
    if (!data || typeof data !== 'object')
      throw new Error('ChatGPT returned an invalid session refresh.')
    const tokens = data as Record<string, unknown>
    if (
      typeof tokens.access_token !== 'string' ||
      !tokens.access_token ||
      typeof tokens.refresh_token !== 'string' ||
      !tokens.refresh_token ||
      typeof tokens.expires_in !== 'number' ||
      !Number.isFinite(tokens.expires_in) ||
      tokens.expires_in <= 0
    ) {
      throw new Error('ChatGPT returned an invalid session refresh.')
    }
    if (tokens.token_type !== undefined && tokens.token_type !== 'Bearer') {
      throw new Error('ChatGPT returned an invalid session refresh.')
    }
    const refreshedScopes =
      typeof tokens.scope === 'string' ? tokens.scope.split(/\s+/).filter(Boolean) : null
    if (
      refreshedScopes &&
      (!refreshedScopes.includes('chatgpt.tokens.use.direct') ||
        !refreshedScopes.includes('resource.invoke'))
    ) {
      throw new Error('ChatGPT plan access is no longer available. Connect again.')
    }
    return updateCredentials((record) => {
      const current = record.chatgpt?.[saved.clientId]
      if (!current || current.subject !== saved.subject)
        throw new Error('ChatGPT needs to be connected again.')
      if (current.refreshToken !== saved.refreshToken) return current.accessToken
      current.accessToken = tokens.access_token as string
      current.refreshToken = tokens.refresh_token as string
      current.expiresAt = Date.now() + (tokens.expires_in as number) * 1000
      if (refreshedScopes) current.scopes = refreshedScopes
      return current.accessToken
    })
  })()
  refreshes.set(saved.clientId, operation)
  void operation.then(
    () => refreshes.delete(saved.clientId),
    () => refreshes.delete(saved.clientId)
  )
  return operation
}

export async function activeCredential(): Promise<{
  provider: ConnectedProvider
  credential: string
}> {
  const record = await readCredentials()
  const active = record.active
  if (!active) throw new Error('Choose an AI connection first.')
  if (active.kind === 'api') {
    const credential = record.apiKeys[active.provider]
    if (!credential) throw new Error('This API key is missing. Connect the provider again.')
    return { provider: active.provider, credential }
  }
  const saved = record.chatgpt?.[active.clientId]
  if (!saved) throw new Error('ChatGPT needs to be connected again.')
  const credential =
    saved.expiresAt <= Date.now() + 120_000 ? await refreshChatGPT(saved) : saved.accessToken
  return { provider: 'chatgpt', credential }
}

export async function sendAiPrompt(model: string, prompt: string): Promise<string> {
  const { provider, credential } = await activeCredential()
  return runProviderPrompt(provider, credential, model, prompt)
}

export async function researchProfessors(prompt: string): Promise<string> {
  const { provider, credential } = await activeCredential()
  if (provider !== 'chatgpt' && provider !== 'openai')
    throw new Error('Connect ChatGPT or OpenAI to use GPT-6 Luna. No other model was selected.')
  return runProviderPrompt(provider, credential, 'gpt-6-luna', prompt, fetch, true)
}
