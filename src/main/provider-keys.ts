import type { ApiProvider, VerifyResult } from '../preload/api'

const requests: Record<
  ApiProvider,
  { url: string; headers: (key: string) => Record<string, string> }
> = {
  openai: {
    url: 'https://api.openai.com/v1/models',
    headers: (key) => ({ Authorization: `Bearer ${key}` })
  },
  anthropic: {
    url: 'https://api.anthropic.com/v1/models?limit=1',
    headers: (key) => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01' })
  },
  openrouter: {
    url: 'https://openrouter.ai/api/v1/key',
    headers: (key) => ({ Authorization: `Bearer ${key}` })
  }
}

export async function verifyProviderKey(provider: ApiProvider, key: string): Promise<VerifyResult> {
  const request = requests[provider]
  if (!request || !key || key.length > 4096 || /[\r\n]/.test(key)) {
    return { status: 'invalid', message: 'Enter a valid API key and try again.' }
  }
  try {
    const response = await fetch(request.url, {
      method: 'GET',
      headers: request.headers(key),
      signal: AbortSignal.timeout(12000),
      redirect: 'error',
      cache: 'no-store'
    })
    if (response.ok) {
      if (provider === 'openrouter') {
        const payload = await response.json()
        if (
          !payload?.data ||
          typeof payload.data !== 'object' ||
          Array.isArray(payload.data) ||
          typeof payload.data.usage !== 'number'
        ) {
          return {
            status: 'invalid',
            message: 'OpenRouter couldn’t confirm this key. Check it and try again.'
          }
        }
      }
      return { status: 'connected', message: 'API key verified.' }
    }
    if (response.status === 401 || response.status === 403) {
      return {
        status: 'invalid',
        message: 'The provider did not accept this key or its permissions.'
      }
    }
    return {
      status: 'unavailable',
      message: 'The provider could not verify the key right now. Try again.'
    }
  } catch {
    return {
      status: 'unavailable',
      message: 'Could not reach the provider. Check your connection and try again.'
    }
  }
}
