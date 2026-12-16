import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  CircleAlert,
  Laptop,
  LogOut,
  Monitor,
  X
} from 'lucide-react'
import { Brand, contact, LocalGuide, opensDialog } from './ui.jsx'
import { ProviderMark } from './Connections.jsx'
import { forgetRequest } from './handoff.js'

const errors = {
  cancelled: 'You cancelled Google sign-in. You can try again or use the desktop app locally.',
  signin: 'Sign-in didn’t finish. Try again in this browser.',
  limited: 'Too many attempts. Wait a minute before signing in again.',
  unavailable: 'Account sign-in is unavailable. You can still use the desktop app locally.'
}
const providerHelp = {
  gmail:
    'Choose the Google mailbox you want to send from. Gmail will ask to read mail and send the messages you review.',
  outlook:
    'Choose your Microsoft mailbox. Review profile, read, send and offline access so Outlook can stay connected.',
  openrouter:
    'OpenRouter is for adults 18 and older. Review the key you’re creating for OutreachMaxx. When you draft, the model host and OpenRouter receive the selected context.',
  chatgpt:
    'Choose your ChatGPT account and review access for drafting. This uses your ChatGPT connection, separate from API billing.'
}
async function api(path, body, signal) {
  const response = await fetch('/api/auth/' + path, {
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
      : AbortSignal.timeout(15000),
    redirect: 'error',
    cache: 'no-store',
    credentials: 'same-origin',
    ...(body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        }
      : {})
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result)
    throw Object.assign(new Error('Account request failed'), { status: response.status })
  return result
}
function AccountRow({ account }) {
  return (
    <div className="identity">
      <span className="avatar">{Array.from(account.name || account.email)[0]?.toUpperCase()}</span>
      <div>
        <strong>{account.name || 'Google account'}</strong>
        <small>{account.email}</small>
      </div>
    </div>
  )
}

function GoogleButton({ desktop }) {
  return (
    <a
      className="button google-button"
      href={'/api/auth/start' + (desktop ? '?flow=desktop' : '')}
      rel="noreferrer"
    >
      <ProviderMark provider="google" />
      Continue with Google
    </a>
  )
}

export function AuthPage({ path, environment, accountSite, handoff = {} }) {
  const desktop = path === '/desktop/authorize',
    connecting = path === '/desktop/connect'
  const { id, target, temporary } = handoff
  const [guide, setGuide] = useState(false)
  const [status, setStatus] = useState('checking')
  const [session, setSession] = useState(null)
  const [pair, setPair] = useState(null)
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  const [busy, setBusy] = useState('')
  const [expiry, setExpiry] = useState(0)
  const submitting = useRef(false)
  function end(next) {
    if (desktop) forgetRequest(id)
    setExpiry(0)
    setStatus(next)
    setPair(null)
    setSession(null)
    setError('')
  }
  useEffect(() => {
    if (location.origin !== accountSite) {
      if (desktop) forgetRequest(id)
      setStatus(desktop || connecting ? 'invalid' : 'canonical')
      return
    }
    if (connecting) {
      setStatus(target ? 'provider' : 'invalid')
      // A provider URL is a one-time desktop handoff. Do not offer it again
      // from the back/forward cache or after the local listener has timed out.
      if (!target) return
      const expired = () => setStatus((current) => (current === 'provider' ? 'invalid' : current))
      const restored = (e) => {
        if (e.persisted) expired()
      }
      const timer = setTimeout(expired, target.provider === 'chatgpt' ? 300000 : 180000)
      window.addEventListener('pageshow', restored)
      return () => {
        clearTimeout(timer)
        window.removeEventListener('pageshow', restored)
      }
    }
    if (desktop && !id) {
      setStatus('invalid')
      return
    }
    const controller = new AbortController()
    const signal = controller.signal
    async function load() {
      setStatus('checking')
      setError('')
      try {
        const me = await api('session', undefined, signal)
        let pending
        if (desktop) {
          pending = me.account
            ? await api('desktop/inspect', { id, csrf: me.csrf }, signal)
            : await api('desktop/pending', { id }, signal)
        }
        if (signal.aborted) return
        if (pending) {
          if (pending.expiresIn <= 0) {
            end('invalid')
            return
          }
          setExpiry(Date.now() + pending.expiresIn * 1000)
          setPair(pending)
        }
        if (!desktop && !handoff.error) {
          const canonical = me.account ? '/account' : '/account/sign-in'
          if (location.pathname !== canonical) history.replaceState(null, '', canonical)
        }
        setSession(me.account ? me : null)
        if (!me.account && desktop && temporary) {
          setStatus('storage')
          return
        }
        if (!attempt && Object.hasOwn(errors, handoff.error)) setError(errors[handoff.error])
        setStatus(me.account ? (desktop ? 'pair' : 'account') : 'signin')
      } catch (e) {
        if (signal.aborted) return
        if (desktop && e.status === 410) end('invalid')
        else {
          setStatus('unavailable')
          setError(
            e.status === 429
              ? 'Too many requests. Wait a minute before trying again.'
              : errors.unavailable
          )
        }
      }
    }
    void load()
    const restore = (e) => {
      if (e.persisted) retry((x) => x + 1)
    }
    window.addEventListener('pageshow', restore)
    return () => {
      controller.abort()
      window.removeEventListener('pageshow', restore)
    }
  }, [accountSite, attempt, connecting, desktop, id, path, target, temporary, handoff.error])

  useEffect(() => {
    if (!desktop || !id || !['signin', 'pair'].includes(status)) return
    // Coming back from the app may mean that the user chose local mode.
    // Recheck on focus, without polling or interrupting an approval in progress.
    const controller = new AbortController()
    const check = () => {
      if (submitting.current) return
      void api('desktop/pending', { id }, controller.signal).catch((e) => {
        if (!controller.signal.aborted && !submitting.current && e.status === 410) end('invalid')
      })
    }
    window.addEventListener('focus', check)
    return () => {
      controller.abort()
      window.removeEventListener('focus', check)
    }
  }, [desktop, id, status])

  useEffect(() => {
    if (!expiry) return
    const timer = setTimeout(
      () => {
        if (!submitting.current) end('invalid')
      },
      Math.max(0, expiry - Date.now())
    )
    return () => clearTimeout(timer)
  }, [expiry])

  async function submit(action) {
    if (submitting.current || !session) return
    submitting.current = true
    setBusy(action)
    setError('')
    try {
      await api(action === 'logout' ? 'logout' : 'desktop/' + action, {
        csrf: session.csrf,
        ...(desktop ? { id } : {})
      })
      if (action === 'logout') {
        history.replaceState(null, '', '/account/sign-in')
        document.title = 'Sign in — OutreachMaxx'
        end('signedout')
      } else end(action === 'approve' ? 'complete' : 'cancelled')
    } catch (e) {
      if (e.status === 410 || (expiry && expiry <= Date.now())) end('invalid')
      else if (e.status === 403) {
        setSession(null)
        retry((x) => x + 1)
      } else
        setError(
          action === 'logout'
            ? 'Sign-out failed. Check your connection and try again.'
            : 'Couldn’t confirm the request. Check your desktop app before trying again.'
        )
    } finally {
      submitting.current = false
      setBusy('')
    }
  }
  const titles = {
    canonical:
      'Sign in on the ' + (environment === 'production' ? 'main' : 'development') + ' site',
    checking: 'Checking your connection…',
    signin: desktop ? 'Sign in to pair your app' : 'Sign in to OutreachMaxx',
    signedout: 'You’re signed out',
    account: 'Your account',
    pair: 'Connect this device?',
    provider: 'Connect ' + (target?.name || 'a service'),
    complete: 'Desktop approved',
    cancelled: 'Connection cancelled',
    invalid: 'Start again from the app',
    storage: 'Allow temporary browser storage',
    unavailable: 'Can’t reach sign-in'
  }
  useEffect(() => {
    if (status !== 'checking') document.title = titles[status] + ' — OutreachMaxx'
  }, [status])

  return (
    <div className="auth-shell">
      <header className="auth-bar wrap">
        <Brand environment={environment} />
        <a className="inline-link" href="/connections">
          Connections <ChevronRight size={15} />
        </a>
      </header>
      <main id="main" className="auth-main">
        <section
          className="auth-card"
          aria-labelledby="auth-title"
          aria-busy={!!busy || status === 'checking'}
        >
          <div className={'auth-symbol ' + status}>
            {status === 'provider' ? (
              <ProviderMark provider={target.provider} />
            ) : status === 'complete' ? (
              <Check />
            ) : status === 'cancelled' ? (
              <X />
            ) : ['storage', 'invalid', 'unavailable'].includes(status) ? (
              <CircleAlert />
            ) : desktop ? (
              <Monitor />
            ) : (
              <img width="60" height="60" alt="" src="/app/app.webp" />
            )}
          </div>
          <h1 id="auth-title" aria-live="polite">
            {titles[status]}
          </h1>
          {status === 'checking' && (
            <>
              <span className="spinner" />
              <noscript>
                <h2>Sign in to OutreachMaxx</h2>
                <p>Enable JavaScript to continue or choose Continue locally in the desktop app.</p>
              </noscript>
            </>
          )}
          {status === 'canonical' && (
            <>
              <p>
                OutreachMaxx uses <strong>{new URL(accountSite).hostname}</strong> for browser
                sign-in. Your account stays on that site.
              </p>
              <a
                className="button primary"
                href={accountSite + '/account/sign-in'}
                rel="noreferrer"
              >
                Continue to sign in <ArrowUpRight size={17} />
              </a>
              <button className="button quiet" {...opensDialog(() => setGuide(true))}>
                <Laptop size={17} />
                Use the app locally
              </button>
            </>
          )}
          {status === 'complete' && (
            <p>
              Return to OutreachMaxx on your computer to finish signing in. You can close this tab.
            </p>
          )}
          {status === 'cancelled' && (
            <p>
              {connecting
                ? 'No new access was granted here. Return to the app and cancel the pending connection.'
                : 'The app wasn’t connected. Return to OutreachMaxx to continue locally or try again.'}
            </p>
          )}
          {status === 'invalid' && (
            <>
              <p>
                This link is missing, expired or already used. Open OutreachMaxx and start a new{' '}
                {connecting ? 'connection' : 'sign-in'} on this computer.
              </p>
              <a className="button secondary" href="/connections">
                Connection guide <ArrowRight size={16} />
              </a>
            </>
          )}
          {status === 'storage' && (
            <p>
              To return to this device request after Google sign-in, allow storage for this site or
              sign in first, then restart pairing from OutreachMaxx.
            </p>
          )}
          {status === 'provider' && (
            <>
              <p>{providerHelp[target.provider]}</p>
              <div className="provider-domain">
                <span>Continue on</span>
                <strong>{target.host}</strong>
              </div>
              <a className="button primary" rel="noreferrer" href={target.url}>
                Continue to {target.name}
                <ArrowUpRight size={18} />
              </a>
              <button className="button quiet" onClick={() => end('cancelled')}>
                Don’t continue
              </button>
              <p className="small">
                Continue only if you started this in OutreachMaxx. Keep the app open on this
                computer until you return.
              </p>
            </>
          )}
          {(status === 'signin' || status === 'signedout') && (
            <>
              <p>
                {desktop
                  ? 'Choose a Google account. You’ll return here to match the code on your computer.'
                  : status === 'signedout'
                    ? 'This browser is signed out. Your desktop and mail connections are unchanged.'
                    : 'Use your Google account to sign in or create an account. This shares your name and verified email.'}
              </p>
              <GoogleButton desktop={desktop} />
              <button className="button quiet local-guide" {...opensDialog(() => setGuide(true))}>
                <Laptop size={17} />
                Use the app locally
              </button>
              <p className="small">
                Gmail, Outlook and AI access are separate choices in the desktop app.
              </p>
            </>
          )}
          {status === 'account' && (
            <>
              <p>You’re signed in on this browser.</p>
              <AccountRow account={session.account} />
              <div className="pair-explainer">
                <Laptop size={20} />
                <div>
                  <strong>Pair a desktop app</strong>
                  <p>
                    Choose Sign in with your browser in OutreachMaxx, then match the code on both
                    screens.
                  </p>
                </div>
              </div>
              <a href="/connections" className="button primary">
                Connection guide <ArrowRight size={17} />
              </a>
              <button disabled={!!busy} className="button quiet" onClick={() => submit('logout')}>
                <LogOut size={16} />
                {busy ? 'Signing out…' : 'Sign out of this browser'}
              </button>
            </>
          )}
          {status === 'pair' && (
            <>
              <p>
                Approve only if you started this request and the code matches the one in
                OutreachMaxx.
              </p>
              <AccountRow account={session.account} />
              <div className="pair-code auth-code">
                <span>Desktop code</span>
                <strong>
                  {pair.code.slice(0, 4)}–{pair.code.slice(4)}
                </strong>
              </div>
              <button
                className="button primary"
                disabled={!!busy}
                onClick={() => submit('approve')}
              >
                {busy === 'approve' ? 'Connecting…' : 'Connect this device'}
                <ArrowRight size={17} />
              </button>
              <button className="button secondary" disabled={!!busy} onClick={() => submit('deny')}>
                {busy === 'deny' ? 'Cancelling…' : 'Cancel request'}
              </button>
              {!busy && (
                <a href="/api/auth/start?flow=desktop" className="inline-link switch-account">
                  Use a different Google account
                </a>
              )}
            </>
          )}
          {error && (
            <p className="auth-error" role="alert">
              {error}
            </p>
          )}
          {status === 'unavailable' && (
            <>
              <button className="button secondary" onClick={() => retry((x) => x + 1)}>
                Try again
              </button>
              <button className="button quiet" {...opensDialog(() => setGuide(true))}>
                How to work locally
              </button>
            </>
          )}
        </section>
        <nav className="auth-foot" aria-label="Account help">
          <a href="/privacy">Privacy</a>
          <a href="/terms">Terms</a>
          <a href={contact}>Support</a>
        </nav>
      </main>
      {guide && <LocalGuide desktop={desktop} close={() => setGuide(false)} />}
    </div>
  )
}
