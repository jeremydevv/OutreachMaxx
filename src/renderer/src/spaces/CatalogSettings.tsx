import { useEffect, useState } from 'react'
import type { CatalogAccess, DirectoryAction, DirectoryResult } from '../../../preload/spaces'
import { AccountSignIn } from '../onboarding/AccountSignIn'
import { errorText } from './connected'
import { Glyph } from './Glyph'
import { SharedDirectory } from './Sources'
import { Action, Badge } from './UI'
import { useWorkspace } from './useWorkspace'
import './catalog-settings.css'

const directory = (input: DirectoryAction): Promise<DirectoryResult> =>
  window.outreachmaxx!.spaces.directory(input)

function useCatalog(): {
  access?: CatalogAccess
  problem: string
  busy: boolean
  update: (input: DirectoryAction) => Promise<void>
} {
  const [access, set] = useState<CatalogAccess>()
  const [problem, warn] = useState('')
  const [busy, working] = useState(true)
  useEffect(() => {
    let active = true
    void directory({ action: 'access' })
      .then((result) => {
        if (active) set(result.access)
      })
      .catch((e) => {
        if (active) warn(errorText(e))
      })
      .finally(() => {
        if (active) working(false)
      })
    return () => {
      active = false
    }
  }, [])
  async function update(input: DirectoryAction): Promise<void> {
    if (busy) return
    working(true)
    warn('')
    try {
      const result = await directory(input)
      if (result.access) set(result.access)
    } catch (e) {
      warn(errorText(e))
    } finally {
      working(false)
    }
  }
  return { access, problem, busy, update }
}

export function CatalogButton(): React.JSX.Element {
  const { go } = useWorkspace()
  const { access } = useCatalog()
  const [open, show] = useState(false)
  return (
    <>
      <Action
        size="small"
        className="push"
        icon="bolt"
        onClick={() => (access?.enabled ? show(true) : go({ page: 'Settings', catalog: 'reach' }))}
      >
        {access?.enabled ? 'Search shared catalog' : 'Accelerate searches'}
      </Action>
      {open && <SharedDirectory signing={!!access?.device} close={() => show(false)} />}
    </>
  )
}

function Access({ email }: { email: string }): React.JSX.Element {
  const { space } = useWorkspace()
  const { access, busy, problem, update } = useCatalog()
  const [agree, check] = useState(false)
  const [open, view] = useState<'browse' | 'mine'>()
  const [device, requestKey] = useState(false)
  const enabled = !!access?.enabled
  const memberDevice = access?.device
  const enable = (sign: boolean): void => {
    if (access && (enabled || agree))
      void update({ action: 'enable', accepted: true, revision: access.revision, device: sign })
  }
  return (
    <div className="ox-catalog-access">
      <div className="ox-catalog-account">
        <span>
          <Glyph name="checkCircle" size={20} />
        </span>
        <div>
          <h2>OutreachMaxx account</h2>
          <p>{email}</p>
        </div>
        <Badge tone="blue">Signed in</Badge>
      </div>
      {access && !enabled && (
        <>
          <label className="ox-catalog-check">
            <input
              type="checkbox"
              checked={agree}
              disabled={busy}
              onChange={(e) => check(e.target.checked)}
            />
            <span>I agree to the Terms of Service and have read the Privacy Policy.</span>
          </label>
          {access.canSign && (
            <label className="ox-catalog-check">
              <input
                type="checkbox"
                checked={device}
                disabled={busy}
                onChange={(e) => requestKey(e.target.checked)}
              />
              <span>
                <strong>Verify this Mac for contributions</strong>
                <small>
                  Use a signing key protected by the Secure Enclave. Your first contribution links
                  its public key to your account.
                </small>
              </span>
            </label>
          )}
          <Action kind="primary" disabled={!agree || busy} onClick={() => enable(device)}>
            {busy ? 'Enabling…' : 'Enable shared catalog'}
          </Action>
        </>
      )}
      {enabled && (
        <>
          <div className="ox-catalog-ready">
            <Glyph name="bolt" size={21} />
            <div>
              <h2>Shared search is on</h2>
              <p>
                {space.goal === 'Research'
                  ? 'Search from Reach in ' + space.name + '.'
                  : 'Open a research Space to look up faculty.'}
              </p>
            </div>
            {space.goal === 'Research' && (
              <Action size="small" kind="primary" onClick={() => view('browse')}>
                Search catalog
              </Action>
            )}
          </div>
          <div className="ox-catalog-ready">
            <Glyph name="shield" size={21} />
            <div>
              <h2>{memberDevice ? 'Signing key verified' : 'Search only'}</h2>
              <p>
                {memberDevice
                  ? 'Device key · ' + memberDevice.match(/.{4}/g)?.join(' ')
                  : access?.canSign
                    ? 'Verify this Mac to contribute profiles you select.'
                    : 'You can search profiles and withdraw earlier contributions on this device.'}
              </p>
            </div>
            {!memberDevice && access?.canSign && (
              <Action size="small" disabled={busy} onClick={() => enable(true)}>
                Verify this Mac
              </Action>
            )}
          </div>
        </>
      )}
      {busy && !access && <p role="status">Checking access…</p>}
      {problem && (
        <p role="alert" className="ox-live-error">
          {problem}
        </p>
      )}
      {!access && !busy && (
        <Action onClick={() => void update({ action: 'access' })}>Check again</Action>
      )}
      <div className="ox-catalog-actions">
        <button className="ox-link" onClick={() => view('mine')}>
          Manage contributions
        </button>
        {enabled && (
          <button
            className="ox-link"
            disabled={busy}
            onClick={() => {
              check(false)
              requestKey(false)
              void update({ action: 'disable' })
            }}
          >
            Turn off catalog
          </button>
        )}
      </div>
      {enabled && (
        <small>
          Turning off the catalog leaves existing contributions in place. You can withdraw them at
          any time.
        </small>
      )}
      {open && (
        <SharedDirectory
          manage={open === 'mine'}
          disabled={!enabled}
          signing={!!memberDevice}
          close={() => view(undefined)}
        />
      )}
    </div>
  )
}

export function CatalogSettings(): React.JSX.Element {
  const { route, go, live } = useWorkspace()
  const canShare = live?.sharedDirectory === 'publish'
  const [problem, warn] = useState('')
  const fromReach = route.catalog === 'reach'
  function policy(page: 'privacy' | 'terms'): void {
    warn('')
    void directory({ action: 'policy', page }).catch(() =>
      warn('Couldn’t open the policy. Check your default browser.')
    )
  }
  return (
    <main className="ox-page ox-catalog" aria-label="Shared catalog settings">
      <button className="ox-link" onClick={() => go(fromReach ? 'Reach' : 'Settings')}>
        <Glyph name="back" size={16} />
        {fromReach ? 'Back to Reach' : 'All settings'}
      </button>
      <div className="ox-catalog-lead">
        <span>
          <Glyph name="bolt" size={28} />
        </span>
        <div>
          <h1>Shared catalog</h1>
          <p>
            Find faculty faster with public profiles other members have already found and reviewed.
          </p>
        </div>
      </div>
      <div className="ox-catalog-grid">
        <div className="ox-catalog-panel">
          <AccountSignIn mode="directory">{(email) => <Access email={email} />}</AccountSignIn>
          <div className="ox-catalog-actions">
            <button className="ox-link" onClick={() => policy('terms')}>
              Terms of Service <Glyph name="upRight" size={14} />
            </button>
            <button className="ox-link" onClick={() => policy('privacy')}>
              Privacy Policy <Glyph name="upRight" size={14} />
            </button>
          </div>
          {problem && (
            <p className="ox-live-error" role="alert">
              {problem}
            </p>
          )}
        </div>
        <aside>
          <section>
            <Glyph name="search" size={19} />
            <div>
              <h2>Search on demand</h2>
              <p>
                Send a topic, name or institution when you search the catalog. Each profile is
                checked against its university page before you add it.
              </p>
            </div>
          </section>
          <section>
            <Glyph name="contacts" size={19} />
            <div>
              <h2>{canShare ? 'Choose what to share' : 'Search only on this device'}</h2>
              <p>
                {canShare
                  ? 'Review each public name, role, institution, email and source link. Your notes, documents and email history stay private.'
                  : 'Find faculty and manage earlier contributions. Sharing a new profile requires a device with a supported signing key.'}
              </p>
            </div>
          </section>
          <section>
            <Glyph name="shield" size={19} />
            <div>
              <h2>Signed contributions</h2>
              <p>
                A device signature ties each submission to its source. New profiles wait for review
                before other members can find them.
              </p>
            </div>
          </section>
        </aside>
      </div>
    </main>
  )
}
