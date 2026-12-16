const mailScopes = {
  gmail:
    'openid email https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly',
  outlook:
    'openid email offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Send https://graph.microsoft.com/Mail.Read',
  chatgpt: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct'
}
const providers = {
  gmail: ['Gmail', 'accounts.google.com', '/o/oauth2/v2/auth', '127.0.0.1', '/callback'],
  outlook: [
    'Outlook',
    'login.microsoftonline.com',
    '/common/oauth2/v2.0/authorize',
    'localhost',
    '/'
  ],
  openrouter: ['OpenRouter', 'openrouter.ai', '/auth', 'localhost', '/callback/'],
  chatgpt: ['ChatGPT', 'auth.openai.com', '/api/accounts/authorize', '127.0.0.1', '/auth/callback']
}
const id = /^[A-Za-z0-9_-]{43}$/
const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const common = [
  'client_id',
  'redirect_uri',
  'response_type',
  'scope',
  'state',
  'code_challenge',
  'code_challenge_method'
]

// These requests are built exclusively by the desktop app. Validate the provider
// and exact loopback contract before offering a link. Never persist an OAuth URL.
export function providerTarget(params) {
  try {
    const provider = params.get('provider')
    const raw = params.get('authorization')
    if (params.size !== 2 || !Object.hasOwn(providers, provider) || !raw || raw.length > 4096)
      return null
    const [name, host, path, loopback, callbackPath] = providers[provider]
    const url = new URL(raw)
    const q = url.searchParams
    if (
      !raw.startsWith('https://' + host + path + '?') ||
      url.origin !== 'https://' + host ||
      url.pathname !== path ||
      url.username ||
      url.password ||
      raw.includes('#')
    )
      return null
    if (
      q.get('code_challenge_method') !== 'S256' ||
      !id.test(q.get('code_challenge') || '') ||
      !id.test(q.get('state') || '')
    )
      return null
    if (provider === 'openrouter') {
      // OpenRouter uses a user-scoped key and a random localhost callback path.
      // No OAuth client ID, scopes, web redirects or billing options are accepted.
      const callback = new URL(q.get('callback_url'))
      const randomPath = callback.pathname.slice(callbackPath.length)
      if (
        q.size !== 5 ||
        q.get('key_label') !== 'OutreachMaxx' ||
        !callback.port ||
        Number(callback.port) < 1024 ||
        !id.test(randomPath) ||
        q.get('callback_url') !==
          'http://' + loopback + ':' + callback.port + callbackPath + randomPath
      )
        return null
      return { provider, name, host, url: url.href }
    }
    const callback = new URL(q.get('redirect_uri'))
    if (
      !callback.port ||
      Number(callback.port) < 1024 ||
      q.get('redirect_uri') !== 'http://' + loopback + ':' + callback.port + callbackPath
    )
      return null
    const extra =
      provider === 'chatgpt'
        ? ['nonce', 'resource', 'ext_agent_host_id', 'agent_name_hint']
        : provider === 'gmail'
          ? ['prompt', 'access_type']
          : ['prompt']
    const allowed = new Set([...common, ...extra])
    if ([...q.keys()].some((k) => !allowed.has(k) || q.getAll(k).length !== 1)) return null
    if (q.get('response_type') !== 'code' || q.get('scope') !== mailScopes[provider]) return null
    const client = q.get('client_id') || ''
    if (
      provider === 'gmail' &&
      (!/^[A-Za-z0-9_-]{1,240}\.apps\.googleusercontent\.com$/.test(client) ||
        q.get('access_type') !== 'offline' ||
        q.get('prompt') !== 'consent select_account')
    )
      return null
    if (provider === 'outlook' && (!guid.test(client) || q.get('prompt') !== 'select_account'))
      return null
    if (
      provider === 'chatgpt' &&
      (!/^[A-Za-z0-9._:-]{1,512}$/.test(client) ||
        !id.test(q.get('nonce') || '') ||
        q.get('resource') !== 'https://api.openai.com/v1' ||
        !/^urn:uuid:/.test(q.get('ext_agent_host_id')) ||
        !guid.test(q.get('ext_agent_host_id').slice(9)) ||
        (client === 'dynamic_agent_client'
          ? q.get('agent_name_hint') !== 'OutreachMaxx'
          : q.has('agent_name_hint')))
    )
      return null
    return { provider, name, host, url: url.href }
  } catch {
    return null
  }
}
