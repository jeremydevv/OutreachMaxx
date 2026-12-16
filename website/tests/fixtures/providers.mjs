// Synthetic desktop authorization requests. Use the application's exact provider
// endpoints, loopback paths, parameters, and scopes without using credentials.
export function handoff(provider = 'gmail', { saved = false, port = 54321 } = {}) {
  if (provider === 'openrouter') {
    const url = new URL('https://openrouter.ai/auth')
    url.search = new URLSearchParams({
      callback_url: 'http://localhost:' + port + '/callback/' + 'P'.repeat(43),
      code_challenge: 'A'.repeat(43),
      code_challenge_method: 'S256',
      key_label: 'OutreachMaxx',
      state: 'S'.repeat(43)
    })
    return new URLSearchParams({ provider, authorization: url.href })
  }
  const guid = '82d5d95a-a5ef-4798-a6c2-a9c44ad4d000'
  const [base, client, callback, scope, extra] = {
    gmail: [
      'https://accounts.google.com/o/oauth2/v2/auth',
      'fixture.apps.googleusercontent.com',
      'http://127.0.0.1:' + port + '/callback',
      'openid email https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly',
      { prompt: 'consent select_account', access_type: 'offline' }
    ],
    outlook: [
      'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
      guid,
      'http://localhost:' + port + '/',
      'openid email offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Send https://graph.microsoft.com/Mail.Read',
      { prompt: 'select_account' }
    ],
    chatgpt: [
      'https://auth.openai.com/api/accounts/authorize',
      saved ? 'app_client_123' : 'dynamic_agent_client',
      'http://127.0.0.1:' + port + '/auth/callback',
      'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
      {
        resource: 'https://api.openai.com/v1',
        ext_agent_host_id: 'urn:uuid:' + guid,
        nonce: 'N'.repeat(43),
        ...(saved ? {} : { agent_name_hint: 'OutreachMaxx' })
      }
    ]
  }[provider]
  const url = new URL(base)
  url.search = new URLSearchParams({
    client_id: client,
    redirect_uri: callback,
    response_type: 'code',
    scope,
    state: 'S'.repeat(43),
    code_challenge: 'A'.repeat(43),
    code_challenge_method: 'S256',
    ...extra
  })
  return new URLSearchParams({ provider, authorization: url.href })
}
