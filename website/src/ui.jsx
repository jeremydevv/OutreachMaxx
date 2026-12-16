import React, { useEffect, useId, useRef, useState } from 'react'
import { ArrowUpRight, ChevronRight, Github, Laptop, Menu, X } from 'lucide-react'
import { repo, support } from '../shared/site.js'

export const contact = 'mailto:' + support

export function Brand({ environment = 'production' }) {
  return (
    <a href="/" className="brand">
      <img width="38" height="38" src="/app/mark.webp" alt="" />
      <span>
        Outreach<b>Maxx</b>
      </span>
      {environment !== 'production' && (
        <>
          {' '}
          <small>{environment === 'development' ? 'Dev' : 'Local'}</small>
        </>
      )}
      <span className="visually-hidden"> home</span>
    </a>
  )
}

// Safari does not normally focus a button clicked with the mouse. Set the
// invoking control explicitly so Escape can return keyboard focus to it.
export function opensDialog(show) {
  return {
    'aria-haspopup': 'dialog',
    onClick(event) {
      event.currentTarget.focus({ preventScroll: true })
      show()
    }
  }
}
export function Modal({ title, close, className = '', children }) {
  const ref = useRef(null)
  const heading = useId()
  const outside = useRef(false)
  useEffect(() => {
    const el = ref.current
    const trigger = document.activeElement
    el.showModal()
    el.querySelector('h2')?.focus({ preventScroll: true })
    return () => {
      el.close()
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={heading}
      className={'modal ' + className}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onPointerDown={(e) => {
        outside.current = e.target === ref.current
      }}
      onClick={(e) => {
        if (e.target === ref.current && outside.current) close()
      }}
    >
      <div className="sheet">
        <div className="sheet-head">
          <h2 id={heading} tabIndex="-1">
            {title}
          </h2>
          <button className="icon-button close" type="button" aria-label="Close" onClick={close}>
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}

export function LocalGuide({ close, desktop = false }) {
  return (
    <Modal title="Use OutreachMaxx locally" close={close}>
      <div className="sheet-body">
        <p>
          Local mode runs in the desktop app. You can search and write drafts without an
          OutreachMaxx account.
        </p>
        <ol className="instructions">
          <li>Open OutreachMaxx on your computer.</li>
          <li>
            {desktop ? (
              <>
                Choose <strong>Cancel and continue locally</strong> on the welcome screen. If you
                started in Settings or the directory, choose <strong>Cancel sign-in</strong>.
              </>
            ) : (
              <>
                Select <strong>Continue locally</strong> on the welcome screen.
              </>
            )}
          </li>
          <li>
            Choose <strong>Continue without AI</strong>, then{' '}
            <strong>Set up email later</strong>. You can connect a sender in Settings.
          </li>
        </ol>
        <p className="small">
          Searches still use public websites. Your mail and AI services connect separately.
        </p>
      </div>
      <div className="sheet-actions">
        <a className="inline-link" href="/connections">
          Connections <ChevronRight size={15} />
        </a>
        {desktop ? (
          <button className="button primary" onClick={close}>
            Got it
          </button>
        ) : (
          <a className="button primary" href="/download">
            <Laptop size={17} /> Desktop releases
          </a>
        )}
      </div>
    </Modal>
  )
}

export function External({ href, children, className = 'inline-link', ...rest }) {
  return (
    <a className={className} href={href} rel="noopener noreferrer" target="_blank" {...rest}>
      {children}
      <ArrowUpRight size={15} />
    </a>
  )
}
const links = [
  ['/#how-it-works', 'Features'],
  ['/download', 'Downloads'],
  ['/connections', 'Connections'],
  ['/project', 'Project']
]

export function Header({ path, environment, accountSite }) {
  const [open, setOpen] = useState(false)
  const [signedIn, setSignedIn] = useState(false)
  const toggle = useRef(null)
  const header = useRef(null)
  useEffect(() => {
    if (!accountSite || location.origin !== accountSite) return
    const controller = new AbortController()
    const check = () =>
      fetch('/api/auth/session', {
        signal: controller.signal,
        cache: 'no-store',
        redirect: 'error'
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((r) => setSignedIn(!!r?.account))
        .catch(() => {})
    check()
    const restored = (e) => {
      if (e.persisted) check()
    }
    const visible = () => {
      if (document.visibilityState === 'visible') check()
    }
    window.addEventListener('pageshow', restored)
    document.addEventListener('visibilitychange', visible)
    return () => {
      controller.abort()
      window.removeEventListener('pageshow', restored)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [accountSite])
  useEffect(() => {
    if (!open) return
    const escape = (e) => {
      if (e.key === 'Escape') {
        setOpen(false)
        toggle.current.focus()
      }
    }
    const dismiss = (e) => {
      if (!header.current?.contains(e.target)) setOpen(false)
    }
    document.addEventListener('keydown', escape)
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('keydown', escape)
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
    }
  }, [open])
  return (
    <header className="site-header" ref={header}>
      <div className="wrap header-inner">
        <Brand environment={environment} />
        <div className="header-actions">
          <a className="button compact" href={signedIn ? '/account' : '/account/sign-in'}>
            {signedIn ? 'Account' : 'Sign in'}
          </a>
          <button
            type="button"
            aria-expanded={open}
            ref={toggle}
            aria-controls="nav"
            className="icon-button menu-toggle"
            aria-label={open ? 'Close menu' : 'Open menu'}
            onClick={() => setOpen(!open)}
          >
            {open ? <X /> : <Menu />}
          </button>
        </div>
        <nav id="nav" aria-label="Main" className={open ? 'main-nav expanded' : 'main-nav'}>
          {links.map(([href, label]) => (
            <a
              href={href}
              key={href}
              onClick={() => setOpen(false)}
              aria-current={path === href ? 'page' : undefined}
            >
              {href === '/project' && <Github size={17} />}
              {label}
            </a>
          ))}
        </nav>
      </div>
    </header>
  )
}

export function Footer({ environment }) {
  return (
    <footer className="site-footer">
      <div className="wrap">
        <div className="footer-top">
          <div>
            <Brand environment={environment} />
            <p>Desktop email outreach for students.</p>
          </div>
          <nav aria-label="Product">
            <strong>Product</strong>
            <a href="/#how-it-works">Features</a>
            <a href="/connections">Connections</a>
            <a href="/download">Downloads</a>
          </nav>
          <nav aria-label="Project">
            <strong>Project</strong>
            <a href={repo} rel="noreferrer">GitHub</a>
            <a href="/project#feedback">Report an issue</a>
            <a href={contact}>Contact support</a>
          </nav>
          <nav aria-label="Account and policies">
            <strong>Account</strong>
            <a href="/account">Your account</a>
            <a href="/privacy">Privacy policy</a>
            <a href="/terms">Terms of service</a>
          </nav>
        </div>
        <div className="footer-bottom">
          <span>© 2026 OutreachMaxx</span>
        </div>
      </div>
    </footer>
  )
}
export function RepoButton() {
  return (
    <External href={repo} className="button secondary">
      <Github size={18} />
      Open GitHub
    </External>
  )
}
