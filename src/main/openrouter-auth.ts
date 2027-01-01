import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { browserHandoff, matchesOAuthValue, respondToCallback } from './browser-handoff'

const failure = 'Couldn’t connect OpenRouter. Try again or use an API key.'
const canceled = 'OpenRouter connection canceled.'
const random = (): string => randomBytes(32).toString('base64url')

// Only the main process holds the verifier, performs the exchange and receives
// the key. A fresh loopback listener is closed on success, cancel, exit or timeout.
export async function authorizeRouter(
  open: (url: string) => Promise<void>,
  signal: AbortSignal
): Promise<string> {
  signal.throwIfAborted()
  const verifier = random()
  const state = random()
  const path = '/callback/' + random()
  const code = await new Promise<string>((resolve, reject) => {
    let host = ''
    let done = false
    const server = createServer({ maxHeaderSize: 16384, requestTimeout: 5000 }, (req, res) => {
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('Referrer-Policy', 'no-referrer')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; base-uri 'none'; frame-ancestors 'none'"
      )
      res.setHeader('Connection', 'close')
      if (
        done ||
        !host ||
        req.method !== 'GET' ||
        req.headers.host !== host ||
        req.socket.remoteAddress !== '127.0.0.1' ||
        !req.url?.startsWith(path + '?')
      ) {
        res.writeHead(404).end()
        return
      }
      const query = new URLSearchParams(req.url.slice(path.length + 1))
      if (query.get('error')) {
        // A denied OpenRouter callback can omit state. Never exchange a code on that path.
        respondToCallback(res, 'openrouter', 'denied')
        finish(undefined, canceled)
        return
      }
      const value = query.get('code')
      if (
        query.getAll('state').length !== 1 ||
        !matchesOAuthValue(query.get('state'), state) ||
        query.getAll('code').length !== 1 ||
        !value ||
        value.length > 4096
      ) {
        respondToCallback(res, 'openrouter', 'invalid')
        return
      }
      respondToCallback(res, 'openrouter', 'checking')
      finish(value)
    })
    const abort = (): void => finish(undefined, canceled)
    const timer = setTimeout(
      () => finish(undefined, 'OpenRouter sign-in timed out. Try again.'),
      180_000
    )
    function finish(value?: string, message = failure): void {
      if (done) return
      done = true
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      server.close()
      if (!value) {
        server.closeAllConnections()
        reject(Error(message))
      } else resolve(value)
    }
    signal.addEventListener('abort', abort, { once: true })
    server.on('error', () => finish())
    server.listen({ host: '127.0.0.1', port: 0, exclusive: true }, () => {
      if (done) {
        server.close()
        return
      }
      const address = server.address()
      if (!address || typeof address === 'string') return finish()
      host = 'localhost:' + address.port
      const auth = new URL('https://openrouter.ai/auth')
      auth.search = new URLSearchParams({
        callback_url: 'http://' + host + path,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
        key_label: 'OutreachMaxx',
        state
      }).toString()
      void open(browserHandoff('openrouter', auth)).catch(() => finish())
    })
  })
  signal.throwIfAborted()
  try {
    const response = await fetch('https://openrouter.ai/api/v1/auth/keys', {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' })
    })
    if (!response.ok) throw Error()
    const result = await response.json()
    if (
      typeof result?.key !== 'string' ||
      !result.key ||
      result.key.length > 4096 ||
      /\s/.test(result.key)
    )
      throw Error()
    return result.key
  } catch {
    throw Error(signal.aborted ? canceled : failure)
  }
}
