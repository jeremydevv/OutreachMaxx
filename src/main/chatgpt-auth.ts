import { browserHandoff, matchesOAuthValue, respondToCallback } from './browser-handoff'
import type { View } from './session'
import { shell } from './platform'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { readCredentials, updateCredentials, type ChatGPTCredential } from './credentials'
import type { AuthEvent } from '../preload/api'

const authorizationEndpoint = 'https://auth.openai.com/api/accounts/authorize'
const tokenEndpoint = 'https://auth.openai.com/api/accounts/oauth/token'
const resource = 'https://api.openai.com/v1'
const issuer = 'https://auth.openai.com'
const scopes = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct'
const jwks = createRemoteJWKSet(new URL('https://auth.openai.com/.well-known/jwks.json'))

type Pending = {
  server: Server
  timer: NodeJS.Timeout
  state: string
  nonce: string
  verifier: string
  clientId: string | null
  priorSubject: string | null
  redirectUri: string
}

function randomUrlSafe(): string {
  return randomBytes(32).toString('base64url')
}

export class ChatGPTAuth {
  private pending: Pending | null = null
  private generation = 0
  constructor(
    private readonly window: View,
    private readonly onEvent?: (event: AuthEvent) => void
  ) {}

  async start(): Promise<{ ok: true } | { ok: false; message: string }> {
    this.cancel(false)
    let server: Server | null = null
    try {
      const credentials = await readCredentials()
      const hostId =
        credentials.hostId ??
        (await updateCredentials((record) => {
          record.hostId ??= `urn:uuid:${randomUUID()}`
          return record.hostId
        }))
      const active = credentials.active
      const saved = active?.kind === 'chatgpt' ? credentials.chatgpt?.[active.clientId] : undefined
      const state = randomUrlSafe(),
        nonce = randomUrlSafe(),
        verifier = randomUrlSafe()
      const callbackServer = createServer((request, response) => {
        const address = callbackServer.address()
        if (!address || typeof address === 'string') {
          respondToCallback(response, 'chatgpt', 'ended')
          return
        }
        if (
          request.method !== 'GET' ||
          !request.url ||
          !request.url.startsWith('/auth/callback?') ||
          request.headers.host !== `127.0.0.1:${address.port}`
        ) {
          response.writeHead(404).end()
          return
        }
        const url = new URL(request.url, 'http://127.0.0.1')
        if (
          url.searchParams.getAll('state').length !== 1 ||
          !matchesOAuthValue(url.searchParams.get('state'), state) ||
          url.searchParams.getAll('code').length > 1 ||
          url.searchParams.getAll('client_id').length > 1
        ) {
          respondToCallback(response, 'chatgpt', 'invalid')
          return
        }
        const result = url.searchParams.has('error')
          ? 'denied'
          : url.searchParams.get('code')
            ? 'checking'
            : 'invalid'
        respondToCallback(response, 'chatgpt', result)
        void this.finish(url)
      })
      server = callbackServer
      await new Promise<void>((resolve, reject) => {
        callbackServer.once('error', reject)
        callbackServer.listen(0, '127.0.0.1', () => {
          callbackServer.off('error', reject)
          resolve()
        })
      })
      const address = server.address()
      if (!address || typeof address === 'string')
        throw new Error('Could not open the sign-in callback.')
      const redirectUri = `http://127.0.0.1:${address.port}/auth/callback`
      const timer = setTimeout(
        () => {
          this.cancel(false)
          this.emit({ type: 'error', message: 'Sign-in timed out. Try again.' })
        },
        5 * 60 * 1000
      )
      timer.unref()
      this.pending = {
        server,
        timer,
        state,
        nonce,
        verifier,
        clientId: saved?.clientId ?? null,
        priorSubject: saved?.subject ?? null,
        redirectUri
      }
      const url = new URL(authorizationEndpoint)
      url.searchParams.set('client_id', saved?.clientId ?? 'dynamic_agent_client')
      if (!saved) url.searchParams.set('agent_name_hint', 'OutreachMaxx')
      if (saved?.idToken) url.searchParams.set('id_token_hint', saved.idToken)
      if (saved?.email) url.searchParams.set('login_hint', saved.email)
      url.searchParams.set('ext_agent_host_id', hostId)
      url.searchParams.set('response_type', 'code')
      url.searchParams.set('redirect_uri', redirectUri)
      url.searchParams.set('scope', scopes)
      url.searchParams.set('resource', resource)
      url.searchParams.set('state', state)
      url.searchParams.set('nonce', nonce)
      url.searchParams.set('code_challenge_method', 'S256')
      url.searchParams.set(
        'code_challenge',
        createHash('sha256').update(verifier).digest('base64url')
      )
      await shell.openExternal(browserHandoff('chatgpt', url))
      return { ok: true }
    } catch {
      this.cancel(false)
      server?.close()
      return { ok: false, message: 'Could not start secure ChatGPT sign-in. Try again.' }
    }
  }

  cancel(notify = true): void {
    this.generation++
    const pending = this.pending
    this.pending = null
    if (!pending) return
    clearTimeout(pending.timer)
    pending.server.close()
    if (notify) this.emit({ type: 'canceled' })
  }

  private emit(
    event: { type: 'connected' | 'canceled' } | { type: 'error'; message: string }
  ): void {
    this.onEvent?.(event)
    if (!this.window.isDestroyed()) this.window.webContents.send('onboarding:auth-event', event)
  }

  private async finish(url: URL): Promise<void> {
    const pending = this.pending
    if (!pending) return
    this.cancel(false)
    const generation = this.generation
    try {
      if (!matchesOAuthValue(url.searchParams.get('state'), pending.state))
        throw new Error('State mismatch')
      if (url.searchParams.has('error')) {
        this.emit({
          type: 'error',
          message: 'Access was denied or sign-in was canceled in the browser.'
        })
        return
      }
      const code = url.searchParams.get('code')
      const issuedId = url.searchParams.get('client_id')
      const clientId = pending.clientId ?? issuedId
      if (
        !code ||
        !clientId ||
        clientId === 'dynamic_agent_client' ||
        clientId.length > 512 ||
        (pending.clientId && issuedId && issuedId !== pending.clientId)
      )
        throw new Error('Incomplete registration')
      const form = new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        code_verifier: pending.verifier,
        redirect_uri: pending.redirectUri,
        resource
      })
      const response = await fetch(tokenEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form,
        signal: AbortSignal.timeout(12000),
        redirect: 'error'
      })
      if (generation !== this.generation) return
      if (!response.ok) throw new Error('Token exchange failed')
      const tokens: unknown = await response.json()
      if (!tokens || typeof tokens !== 'object') throw new Error('Invalid token response')
      const t = tokens as Record<string, unknown>
      if (
        typeof t.id_token !== 'string' ||
        typeof t.access_token !== 'string' ||
        typeof t.refresh_token !== 'string' ||
        typeof t.scope !== 'string'
      )
        throw new Error('Incomplete token response')
      const granted = t.scope.split(/\s+/).filter(Boolean)
      if (!granted.includes('chatgpt.tokens.use.direct') || !granted.includes('resource.invoke')) {
        throw new Error('Plan access not granted')
      }
      const verified = await jwtVerify(t.id_token, jwks, {
        issuer,
        audience: clientId,
        algorithms: ['RS256'],
        requiredClaims: ['exp', 'iat', 'sub', 'nonce']
      })
      if (generation !== this.generation) return
      const claims = verified.payload
      if (
        !matchesOAuthValue(claims.nonce, pending.nonce) ||
        typeof claims.sub !== 'string' ||
        !claims.sub ||
        (pending.priorSubject && claims.sub !== pending.priorSubject)
      )
        throw new Error('Identity mismatch')
      const credential: ChatGPTCredential = {
        clientId,
        subject: claims.sub,
        email: typeof claims.email === 'string' ? claims.email : undefined,
        idToken: t.id_token,
        accessToken: t.access_token,
        refreshToken: t.refresh_token,
        scopes: granted,
        expiresAt: Date.now() + (typeof t.expires_in === 'number' ? t.expires_in : 3600) * 1000
      }
      if (generation !== this.generation) return
      await updateCredentials((credentials) => {
        if (generation !== this.generation) return
        credentials.chatgpt = { ...credentials.chatgpt, [clientId]: credential }
        credentials.active = { kind: 'chatgpt', clientId }
      })
      if (generation === this.generation) this.emit({ type: 'connected' })
    } catch {
      if (generation === this.generation)
        this.emit({
          type: 'error',
          message: 'ChatGPT authorization could not be verified. Try again.'
        })
    }
  }
}
