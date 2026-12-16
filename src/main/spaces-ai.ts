import { deviceModels, localDraft, removeModel, unloadModel, activateModel } from './models/device'
import { shell } from 'electron'
import { withSpaceStore } from './desk-service'
import { readCredentials, updateCredentials, type CredentialRecord } from './credentials'
import { askAi, cancelAi } from './desk-ai'
import { trackAi } from './ai-activity'
import { verifyProviderKey } from './provider-keys'
import { listProviderModels, runProviderPrompt } from './provider-client'
import { appleDraft, appleStatus, requireApple } from './apple-ai'
import { checkRoute, routerDraft, samePrice } from './openrouter'
import { authorizeRouter } from './openrouter-auth'
import { runDraft, emailSchema, type DraftParts } from './draft-contract'
import { text } from './outreach-domain'
import type { DraftProvider, DraftRequest, ProviderChange, ProviderInfo } from '../preload/spaces'

function connection(record: CredentialRecord): Omit<ProviderInfo, 'apple' | 'device'> {
  const { active, apiKeys } = record
  const chatgpt = active?.kind === 'chatgpt' && !!record.chatgpt?.[active.clientId]
  const available = {
    chatgpt,
    openai: !!apiKeys.openai,
    anthropic: !!apiKeys.anthropic,
    openrouter: !!apiKeys.openrouter
  }
  const saved =
    record.spacesAI === undefined && chatgpt
      ? { provider: 'chatgpt' as const, model: 'gpt-6-luna' }
      : record.spacesAI
  // Keep an offline device's choice visible. Never substitute a network model.
  const selected =
    saved && (saved.provider === 'local' || saved.provider === 'apple' || available[saved.provider])
      ? saved
      : undefined
  const routerRoute = available.openrouter ? (record.spacesRouter ?? selected?.route) : undefined
  return { ...available, selected, routerRoute }
}

export async function getProviders(): Promise<ProviderInfo> {
  const [record, apple, device] = await Promise.all([
    readCredentials(),
    appleStatus(),
    deviceModels()
  ])
  return { ...connection(record), apple, device }
}

let running: AbortController | undefined
let changing: AbortController | undefined
let usingPlan = false
let connectingLocal = false
let connectingRouter = false
export function pauseModel(): void {
  if (connectingLocal) changing?.abort(Error('Download paused.'))
}
export function releaseAI(): void {
  cancelDrafting()
  changing?.abort()
  unloadModel()
}
export function cancelRouter(): void {
  if (connectingRouter) changing?.abort(Error('Connection canceled.'))
}
export function cancelDrafting(): void {
  running?.abort(Error('Drafting stopped.'))
  if (usingPlan) cancelAi()
}

export async function configureAI(change: ProviderChange): Promise<ProviderInfo> {
  if (running || changing) throw Error('Finish the current task before changing your provider.')
  const controller = new AbortController()
  changing = controller
  connectingLocal = change?.action === 'connect' && change.provider === 'local'
  connectingRouter =
    change?.action === 'link-router' ||
    (change?.action === 'connect' && change.provider === 'openrouter')
  try {
    await saveConnection(change, controller.signal)
    if (change.action === 'manual' || (change.action === 'connect' && change.provider !== 'local'))
      unloadModel()
    return await getProviders()
  } catch (e) {
    if (controller.signal.aborted) throw controller.signal.reason
    if (
      e instanceof Error &&
      !('code' in e) &&
      !(e instanceof TypeError) &&
      !(e instanceof SyntaxError)
    )
      throw e
    throw Error('Couldn’t update this connection. Check your settings and try again.')
  } finally {
    changing = undefined
    connectingLocal = false
    connectingRouter = false
  }
}

async function saveConnection(change: ProviderChange, signal: AbortSignal): Promise<void> {
  if (change?.action === 'delete-model') {
    await removeModel(change.model)
    return updateCredentials((r) => {
      if (r.spacesAI?.provider === 'local' && r.spacesAI.model === change.model) r.spacesAI = null
    })
  }
  if (change?.action === 'connect' && change.provider === 'local') {
    await activateModel(change.model, signal, change.download === true)
    return updateCredentials((r) => {
      signal.throwIfAborted()
      r.spacesAI = { provider: 'local', model: change.model }
    })
  }
  if (change?.action === 'manual')
    return updateCredentials((r) => {
      r.spacesAI = null
    })
  if (!change || !['connect', 'remove', 'link-router'].includes(change.action))
    throw Error('Choose a provider.')
  const { provider } = change
  if (change.action === 'connect' && (provider === 'apple' || provider === 'chatgpt')) {
    if (provider === 'apple') await requireApple()
    return updateCredentials((r) => {
      signal.throwIfAborted()
      if (provider === 'chatgpt' && !connection(r).chatgpt) throw Error('Connect ChatGPT first.')
      r.spacesAI = { provider, model: provider === 'apple' ? 'on-device' : 'gpt-6-luna' }
    })
  }
  if (provider !== 'openai' && provider !== 'anthropic' && provider !== 'openrouter')
    throw Error('Choose a provider.')
  if (change.action === 'link-router' && provider !== 'openrouter')
    throw Error('Choose OpenRouter.')
  if (change.action === 'remove')
    return updateCredentials((r) => {
      if (provider === 'openrouter') delete r.spacesRouter
      if (r.active?.kind === 'api' && r.active.provider === provider) r.active = null
      if (r.spacesAI?.provider === provider) r.spacesAI = null
      delete r.apiKeys[provider]
    })

  const stored = await readCredentials()
  signal.throwIfAborted()
  const route =
    change.action === 'connect' && change.provider === 'openrouter'
      ? await checkRoute(
          text(change.model, 'model', 140),
          text(change.endpoint, 'provider', 140),
          signal,
          true,
          change.approvedPrice
        )
      : undefined
  if (
    route &&
    change.action === 'connect' &&
    change.provider === 'openrouter' &&
    (change.host !== undefined || !!route.pricing) &&
    change.host !== route.host
  )
    throw Error('The model host changed. Review it again before connecting.')
  const browser = change.provider === 'openrouter' && change.browser === true
  const key = browser
    ? await authorizeRouter((url) => shell.openExternal(url), signal)
    : change.key === undefined
      ? stored.apiKeys[provider]
      : text(change.key, 'API key', 4096)
  if (!key || /[\r\n]/.test(key)) throw Error('Enter a valid API key.')
  signal.throwIfAborted()
  const checked = await verifyProviderKey(provider, key)
  signal.throwIfAborted()
  if (checked.status !== 'connected') throw Error(checked.message)
  let selected: DraftProvider | undefined
  if (route) selected = { provider: 'openrouter', model: route.model, route }
  else if (change.action !== 'link-router') {
    const models = await listProviderModels(provider, key)
    const available = models.filter(({ id }) =>
      provider === 'anthropic'
        ? /^claude-[\w.-]+$/.test(id)
        : /^gpt-[\w.-]+$/.test(id) &&
          !/(realtime|transcribe|codex|chat-latest|preview|tts|image|embedding|search|audio)/.test(
            id
          )
    )
    const preferred =
      provider === 'anthropic' ? /^claude-sonnet-/ : /^gpt-(?:6-luna|5-mini|4\.1-mini)$/
    const choice = change.model
      ? available.find((m) => m.id === change.model)
      : (available.find((m) => preferred.test(m.id)) ?? available[0])
    if (!choice) throw Error('No supported text model is available with this key.')
    selected = { provider, model: choice.id }
  }
  return updateCredentials((r) => {
    signal.throwIfAborted()
    if (r.apiKeys[provider] !== stored.apiKeys[provider])
      throw Error('The connection changed. Choose it again.')
    r.apiKeys[provider] = key
    if (route) r.spacesRouter = route
    if (selected) r.spacesAI = selected
  })
}

export async function generateDraft(request: DraftRequest): Promise<DraftParts> {
  if (running || changing) throw Error('Wait for the current task to finish.')
  if (
    !Array.isArray(request?.previous) ||
    request.previous.length > 125 ||
    request.previous.some((p) => typeof p !== 'string' || p.length > 5000)
  )
    throw Error('Check earlier drafts.')
  const controller = new AbortController()
  const { signal } = controller
  running = controller
  try {
    const record = await readCredentials()
    const selected = connection(record).selected
    if (!selected) throw Error('Connect a provider in Settings or choose manual drafting.')
    const { provider, model, route } = selected
    if (
      request.selection?.provider !== provider ||
      request.selection.model !== model ||
      request.selection.route?.endpoint !== route?.endpoint ||
      !samePrice(request.selection.route?.pricing, route?.pricing) ||
      request.selection.route?.host !== route?.host
    )
      throw Error('Your drafting provider changed. Review the connection and try again.')
    usingPlan = provider === 'chatgpt'
    return await trackAi(() =>
      runDraft(
        request,
        signal,
        provider === 'openrouter' ? 1 : 3,
        async (input) => {
          signal.throwIfAborted()
          if (provider === 'apple') return appleDraft(input, signal)
          if (provider === 'local') return localDraft(model, input, signal)
          const prompt = input.instructions + '\n' + input.prompt
          if (provider === 'chatgpt') return askAi(prompt, false, undefined, true)
          const key = record.apiKeys[provider]
          if (!key) throw Error('Reconnect your provider in Settings.')
          if (provider === 'openrouter') {
            if (!route || route.model !== model)
              throw Error('Choose an OpenRouter model in Settings.')
            return routerDraft(key, route, input, signal)
          }
          return runProviderPrompt(
            provider,
            key,
            model,
            prompt,
            fetch,
            false,
            signal,
            provider === 'openai' && /^gpt-(?:4\.1|5|6)(?:[-.]|$)/.test(model)
              ? emailSchema
              : undefined
          )
        },
        (key) =>
          withSpaceStore((store) => {
            signal.throwIfAborted()
            if (store.get('spaces-used-drafts', key)) return false
            store.put('spaces-used-drafts', key, true)
            return true
          })
      )
    )
  } finally {
    running = undefined
    usingPlan = false
  }
}
