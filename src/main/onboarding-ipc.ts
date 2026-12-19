import { readCredentials, updateCredentials } from './credentials'
import { verifyProviderKey } from './provider-keys'
import { ChatGPTAuth } from './chatgpt-auth'
import type { ApiProvider, VerifyResult } from '../preload/api'

import { AccountAuth } from './account-auth'
import { shell } from './platform'
import type { DesktopSession } from './session'
const providerNames: Record<ApiProvider, string> = {
  openai: 'OpenAI',
  anthropic: 'Claude',
  openrouter: 'OpenRouter'
}
const providerHelp: Record<ApiProvider | 'gmail' | 'outlook', string> = {
  gmail: 'https://github.com/jeremydevv/OutreachMaxx#gmail',
  outlook: 'https://github.com/jeremydevv/OutreachMaxx#outlook',
  openai: 'https://platform.openai.com/api-keys',
  anthropic: 'https://platform.claude.com/settings/keys',
  openrouter: 'https://openrouter.ai/settings/keys'
}

function isProvider(value: unknown): value is ApiProvider {
  return value === 'openai'
}

export function registerOnboarding(window: DesktopSession): void {
  const chatgptAuth = new ChatGPTAuth(window)
  const accountAuth = new AccountAuth(window)
  for (const [channel, action] of [
    ['account:signout', () => accountAuth.signOut()],
    ['account:status', () => accountAuth.status()],
    ['account:start', () => accountAuth.start()],
    ['account:cancel', () => accountAuth.cancel()]
  ] as const)
    window.handle(channel, action)
  window.onClose(() => accountAuth.cancel())

  window.handle('onboarding:status', async () => {
    const credentials = await readCredentials()
    const active = credentials.active
    const connected =
      active?.kind === 'api'
        ? active.provider === 'openai' && !!credentials.apiKeys[active.provider]
        : active?.kind === 'chatgpt'
          ? !!credentials.chatgpt?.[active.clientId]
          : false
    return {
      connected,
      providerName: connected
        ? active?.kind === 'api'
          ? providerNames[active.provider]
          : 'ChatGPT'
        : null
    }
  })
  window.handle(
    'onboarding:verify-key',
    async (provider: unknown, value: unknown): Promise<VerifyResult> => {
      if (!isProvider(provider) || typeof value !== 'string')
        return { status: 'invalid', message: 'Enter a valid API key and try again.' }
      const key = value.trim()
      try {
        await readCredentials()
      } catch {
        return {
          status: 'unavailable',
          message: 'Secure storage is unavailable. The key was not sent or saved.'
        }
      }
      const result = await verifyProviderKey(provider, key)
      if (result.status !== 'connected') return result
      try {
        await updateCredentials((credentials) => {
          credentials.apiKeys[provider] = key
          credentials.active = { kind: 'api', provider }
        })
        return result
      } catch {
        return {
          status: 'unavailable',
          message: 'Secure storage is unavailable. The key was not saved.'
        }
      }
    }
  )
  window.handle('onboarding:provider-help', async (provider: unknown) => {
    if (
      !isProvider(provider) &&
      provider !== 'anthropic' &&
      provider !== 'openrouter' &&
      provider !== 'gmail' &&
      provider !== 'outlook'
    )
      return
    await shell.openExternal(providerHelp[provider])
  })
  window.handle('onboarding:start-chatgpt', async () => {
    return chatgptAuth.start()
  })
  window.handle('onboarding:cancel-chatgpt', async () => {
    chatgptAuth.cancel()
  })
  window.onClose(() => chatgptAuth.cancel(false))
}
