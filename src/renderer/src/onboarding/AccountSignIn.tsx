import { useEffect, useId, useRef, useState } from 'react'
import { Icon } from '../components/Icon'
import lightMark from '../../../../branding/icon-light.png'
import './account-sign-in.css'

type AccountProps = {
  mode?: 'startup' | 'manage' | 'directory' | 'gmail'
  children: React.ReactNode | ((email: string) => React.ReactNode)
}

export function AccountSignIn({ children, mode = 'startup' }: AccountProps): React.JSX.Element {
  const [view, setView] = useState<'checking' | 'signin' | 'waiting' | 'done' | 'local'>(
    window.outreachmaxx ? 'checking' : mode === 'startup' ? 'local' : 'signin'
  )
  const id = useId()
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const started = useRef(false)
  useEffect(() => {
    let active = true
    async function check(): Promise<void> {
      try {
        const s = await window.outreachmaxx?.getAccountStatus()
        if (!active) return
        setEmail(s?.email || '')
        setView(s?.connected ? 'done' : 'signin')
      } catch {
        if (active) setView('signin')
      }
    }
    if (window.outreachmaxx) void check()
    const unsubscribe = window.outreachmaxx?.onAccountEvent((event) => {
      if (!active || !started.current) return
      started.current = false
      if (event.type === 'connected') {
        setView('checking')
        void check()
      } else {
        setError(event.type === 'error' ? event.message : 'Sign-in cancelled.')
        setView('signin')
      }
    })
    return () => {
      active = false
      unsubscribe?.()
      if (started.current) {
        started.current = false
        void window.outreachmaxx?.cancelAccountSignIn()
      }
    }
  }, [])
  if (view === 'done' || (view === 'local' && mode === 'startup'))
    return <>{typeof children === 'function' ? children(email) : children}</>

  async function start(): Promise<void> {
    if (started.current) return
    started.current = true
    setBusy(true)
    setError('')
    try {
      const result = await window.outreachmaxx?.startAccountSignIn()
      if (!started.current) return
      if (result?.ok) {
        setCode(result.code)
        setView('waiting')
      } else {
        started.current = false
        setError(result?.message || 'Open the desktop app to sign in.')
      }
    } catch {
      started.current = false
      setError('Could not start sign-in. Try again.')
    } finally {
      setBusy(false)
    }
  }
  function cancel(): void {
    started.current = false
    void window.outreachmaxx?.cancelAccountSignIn()
    setView(mode === 'startup' ? 'local' : 'signin')
  }

  const directory = mode === 'directory' || mode === 'gmail'
  const waiting = view === 'waiting'
  return (
    <div className={directory ? 'ox-directory-signin' : 'account-entry'}>
      <section aria-labelledby={id}>
        {!directory && (
          <div className="account-entry__brand">
            <img src={lightMark} alt="" width="40" height="40" />
            <span>
              Outreach<em>Maxx</em>
            </span>
          </div>
        )}
        <h1 id={id}>
          {waiting
            ? 'Finish in your browser'
            : mode === 'gmail'
              ? 'Sign in to connect Gmail'
              : directory
                ? 'Sign in to use the directory'
                : mode === 'startup'
                  ? 'Welcome to OutreachMaxx'
                  : 'Your OutreachMaxx account'}
        </h1>
        <p>
          {waiting
            ? 'Match the code below, then choose Connect this device in your browser.'
            : mode === 'startup'
              ? 'Continue locally to find contacts and write drafts, or sign in with Google to use your OutreachMaxx account.'
              : 'Sign in with Google to create or open your OutreachMaxx account. Your sending accounts stay separate.'}
        </p>
        {waiting && (
          <div className="account-entry__code" role="status">
            {code.slice(0, 4)}–{code.slice(4)}
          </div>
        )}
        {view === 'checking' ? (
          <p role="status">Checking your account…</p>
        ) : (
          !waiting && (
            <button className="account-entry__primary" disabled={busy} onClick={() => void start()}>
              {busy ? (
                'Opening browser…'
              ) : (
                <>
                  Sign in with your browser <Icon name="external" size={16} />
                </>
              )}
            </button>
          )
        )}
        {error && (
          <p className="account-entry__error" role="alert">
            {error}
          </p>
        )}
        {((mode === 'startup' && view !== 'checking') || waiting) && (
          <button className="account-entry__local" onClick={cancel}>
            {mode !== 'startup'
              ? 'Cancel sign-in'
              : waiting || busy
                ? 'Cancel and continue locally'
                : 'Continue locally'}
          </button>
        )}
        {mode === 'startup' && (
          <small>
            {waiting
              ? 'Keep this window open until you finish signing in.'
              : 'You can sign in later from Account. Gmail, Outlook and AI access are separate choices.'}
          </small>
        )}
      </section>
    </div>
  )
}
