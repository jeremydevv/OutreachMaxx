import { app } from './platform'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { ServerResponse } from 'node:http'

declare const __OUTREACH_DEVELOPMENT__: boolean
// All desktop OAuth states and nonces are 32 random bytes encoded as base64url.
export function matchesOAuthValue(received: unknown, expected: string): boolean {
  return (
    typeof received === 'string' &&
    /^[A-Za-z0-9_-]{43}$/.test(received) &&
    /^[A-Za-z0-9_-]{43}$/.test(expected) &&
    timingSafeEqual(Buffer.from(received), Buffer.from(expected))
  )
}

const providers = {
  gmail: 'Gmail',
  outlook: 'Outlook',
  chatgpt: 'ChatGPT',
  openrouter: 'OpenRouter'
}
type Connection = keyof typeof providers
type CallbackState = 'checking' | 'denied' | 'invalid' | 'ended'

export function developmentBuild(): boolean {
  return (
    !app.isPackaged ||
    (typeof __OUTREACH_DEVELOPMENT__ !== 'undefined' && __OUTREACH_DEVELOPMENT__) ||
    /\b(dev(?:elopment)?|preview|local)\b/i.test(app.getName())
  )
}
export function accountOrigin(): string {
  return developmentBuild() ? 'https://dev.outreachmaxx.org' : 'https://outreachmaxx.org'
}

export function browserHandoff(provider: Connection, authorization: URL): string {
  // Keep state and PKCE parameters out of the website request and referrer.
  // Identity hints belong only to the provider.
  const target = new URL(authorization)
  target.searchParams.delete('id_token_hint')
  target.searchParams.delete('login_hint')
  const url = new URL('/desktop/connect', accountOrigin())
  url.hash = new URLSearchParams({ provider, authorization: target.href }).toString()
  return url.href
}

// This is the browser's last page, served from an ephemeral loopback port.
// Only fixed labels belong here. Never echo the callback URL, code, account,
// provider error or token. The desktop still has to check the code exchange.
export function respondToCallback(
  response: ServerResponse,
  provider: Connection,
  state: CallbackState
): void {
  const nonce = randomBytes(24).toString('base64')
  const service = providers[provider]
  const pages = {
    checking: [
      'Return to OutreachMaxx',
      'Your app is checking the ' +
        service +
        ' connection. You can close this tab and see the result in the app.'
    ],
    denied: [
      service + ' wasn’t connected',
      'No new access was granted. Return to OutreachMaxx to try again or continue without connecting.'
    ],
    invalid: [
      'Check your sign-in request',
      'This page doesn’t match the ' +
        service +
        ' request in OutreachMaxx. Return to the app and start a new connection.'
    ],
    ended: [
      'This link has already been used',
      'Return to OutreachMaxx to check your ' + service + ' connection. You can close this tab.'
    ]
  }
  const [title, detail] = pages[state]
  const face =
    state === 'checking'
      ? 'M4 12h15m-6-6 6 6-6 6'
      : state === 'invalid'
        ? 'M12 8v5m0 3v.1M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20'
        : 'M6 6l12 12M6 18 18 6'
  const status = state === 'invalid' ? 400 : state === 'ended' ? 409 : 200
  response.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy':
      "default-src 'none'; style-src 'nonce-" +
      nonce +
      "'; script-src 'nonce-" +
      nonce +
      "'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
  })
  response.end(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <title>${title} — OutreachMaxx</title>
  <script nonce="${nonce}">history.replaceState(null,'','/auth/complete')</script>
  <style nonce="${nonce}">
    *{box-sizing:border-box}
    body{--accent:#0b49d7;--text:#162238;--muted:#42516a;--surface:white;--line:#dee7f6;
      margin:0;min-height:100vh;min-height:100dvh;color:var(--text);
      background:radial-gradient(ellipse 58% 70% at 2% 92%,#e0efff,transparent),
        radial-gradient(ellipse 55% 70% at 98% 75%,#e5edff,transparent),linear-gradient(#fff,#f4f8ff);
      font:400 16px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;
      display:grid;grid-template-rows:auto 1fr;letter-spacing:-.012em;-webkit-font-smoothing:antialiased}
    header{width:min(1180px,89.5%);margin:auto;padding:21px 0;display:flex;align-items:center;font-size:21px;font-weight:650;letter-spacing:-.05em}
    header svg{margin-right:8px}header span{color:var(--accent)}
    main{display:grid;place-items:center;padding:42px 18px calc(100px + env(safe-area-inset-bottom))}
    article{border:1px solid var(--line);background:var(--surface);border-radius:28px;max-width:460px;text-align:center;
      padding:clamp(26px,7vw,40px);box-shadow:0 18px 58px -10px #132b552b,0 3px 8px #132b550c}
    .symbol{margin:0 auto 22px;height:60px;width:60px;display:grid;place-items:center;border:1px solid var(--line);
      border-radius:18px;color:var(--accent);box-shadow:0 10px 34px -12px #13366e26,0 1px 4px #102e5c09}
    h1{font-size:clamp(1.58rem,6vw,1.84rem);line-height:1.16;letter-spacing:-.042em;text-wrap:balance;margin:0}
    p{color:var(--muted);text-wrap:pretty;margin:14px 0 0}
    @media(prefers-color-scheme:dark){body{--surface:#1c2330;--text:#eff4ff;--muted:#c1cce0;--accent:#90b9ff;
      --line:#354258;background:radial-gradient(ellipse at 15% 100%,#182945,#10141b 70%)}}
  </style>
</head>
<body>
  <header><svg width="34" height="32" viewBox="0 0 135 135" fill="var(--accent)" aria-hidden="true">
    <path d="M76 61 66 49A24 24 0 1 0 76 83L85 94A39 38 0 1 1 87 49ZM87 49 99 37 89 27 121 25 121 58 110 47 94 64ZM85 72 94 64 94 81ZM85 94 94 81 118 109H96Z"/>
  </svg>Outreach<span>Maxx</span></header>
  <main><article><div class="symbol"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${face}"/></svg></div>
    <h1>${title}</h1><p>${detail}</p>
  </article></main>
</body></html>`)
}
