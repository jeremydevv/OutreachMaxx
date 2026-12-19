import { AccountMenu } from '../onboarding/AccountMenu'
import { ModelLibrary } from './LocalModels'
import { SharedDirectory } from './Sources'
import { AIConnection, MailConnector } from './LiveConnections'
import { errorText, accountChange } from './connected'
import { Choice } from './Controls'
import { useState } from 'react'
import {
  archiveInactive,
  revealDecision,
  address,
  count,
  service,
  type Preferences,
  type AccountId
} from './model'
import { Cancel, Action, Badge, Modal, Popup } from './UI'
import { Glyph } from './Glyph'
import { useWorkspace } from './useWorkspace'
import gmail from '../assets/providers/google.svg'
import outlook from '../assets/providers/outlook.svg'
import './preferences.css'

export function ProviderMark({ provider }: { provider: AccountId }): React.JSX.Element {
  return (
    <img
      className="ox-provider"
      alt=""
      width={24}
      height={24}
      src={service(provider) === 'Gmail' ? gmail : outlook}
    />
  )
}

function Toggle({
  title,
  detail,
  on,
  change
}: {
  title: string
  detail: string
  on: boolean
  change: (on: boolean) => void
}): React.JSX.Element {
  return (
    <div className="ox-inline">
      <span>
        <strong>{title}</strong>
        <small>{detail}</small>
      </span>
      <button
        className="ox-switch"
        role="switch"
        aria-label={title}
        aria-checked={on}
        onClick={() => change(!on)}
      >
        <i />
      </button>
    </div>
  )
}

declare global {
  interface Window {
    checkDesktopUpdates?: () => void
  }
}
export function Settings(): React.JSX.Element {
  const { data, update, notify, live } = useWorkspace()
  const prefs = data.prefs
  const [directory, manage] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [disconnect, setDisconnect] = useState<AccountId>()
  function accountUse(provider: AccountId): { drafts: number; threads: number; pinned: number } {
    const people = data.spaces.flatMap((s) => s.people)
    return {
      drafts: people.filter((p) => p.draft?.sender === provider).length,
      threads: people.filter((p) => p.messages.some((m) => m.sender === provider)).length,
      pinned: people.filter((p) => p.sender === provider).length
    }
  }
  const affected = disconnect && accountUse(disconnect)
  function save(changes: Partial<Preferences>, at?: number): void {
    update((prev) => {
      const next = { ...prev, prefs: { ...prev.prefs, ...changes } }
      if (changes.revealDecisions === false)
        next.spaces = prev.spaces.map((space) => ({
          ...space,
          people: space.people.map(revealDecision)
        }))
      return at ? archiveInactive(next, at) : next
    })
  }
  function remove(a: AccountId): void {
    if (live) {
      void accountChange(live, 'disconnect', a)
        .then(() => notify({ text: address(a) + ' disconnected' }))
        .catch((e) => notify({ text: errorText(e) }))
      setDisconnect(undefined)
      return
    }
  }
  return (
    <main className="ox-page ox-preferences">
      <div className="ox-page-title">
        <h1>Settings</h1>
        {live && <AccountMenu />}
      </div>
      <div className="ox-setting-section">
        <div>
          <h2>Sending accounts</h2>
          <p>Shared across Spaces</p>
        </div>
        <div>
          {prefs.accounts.map((a) => (
            <div className="ox-account-row" key={a}>
              <ProviderMark provider={a} />
              <div>
                <strong>{service(a)}</strong>
                <small>{address(a)}</small>
              </div>
              {prefs.sender === a && <Badge tone="blue">Default</Badge>}
              <small className="ox-account-use">{count(accountUse(a).drafts, 'draft')}</small>
              <Popup
                align="right"
                buttonClass="ox-control"
                label={(a === 'Gmail' || a === 'Outlook' ? a : address(a)) + ' options'}
                trigger={<Glyph name="dots" size={21} />}
              >
                {(close) => (
                  <>
                    {a !== prefs.sender && (
                      <button
                        className="ox-menu-item"
                        onClick={() => {
                          if (live) {
                            close()
                            void accountChange(live, 'defaultAccount', a)
                              .then(() => notify({ text: address(a) + ' is the default sender' }))
                              .catch((e) => notify({ text: errorText(e) }))
                            return
                          }
                          save({ sender: a })
                          close()
                          notify({ text: address(a) + ' is the default sender' })
                        }}
                      >
                        <Glyph name="checkCircle" size={17} />
                        Make default
                      </button>
                    )}
                    <button
                      className="ox-menu-item is-destructive"
                      onClick={() => {
                        close()
                        setDisconnect(a)
                      }}
                    >
                      <Glyph name="minus" size={17} />
                      Disconnect {service(a)}
                    </button>
                  </>
                )}
              </Popup>
            </div>
          ))}
          {!prefs.accounts.length && (
            <p className="ox-no-sender">Connect an account to send your saved drafts.</p>
          )}
          <Action icon="plus" size="small" onClick={() => setConnecting(true)}>
            Add email account
          </Action>
        </div>
      </div>
      <div className="ox-setting-section">
        <div>
          <h2>AI assistance</h2>
          <p>Model and connections</p>
        </div>
        {live ? <AIConnection live={live} /> : null}
      </div>
      {live?.ai.device.supported && (
        <div className="ox-setting-section">
          <div>
            <h2>Local models</h2>
            <p>Downloads and storage</p>
          </div>
          <ModelLibrary live={live} />
        </div>
      )}
      <div className="ox-setting-section">
        <div>
          <h2>Appearance</h2>
          <p>Workspace and mail</p>
        </div>
        <div className="ox-option-list">
          <div className="ox-inline">
            <strong>Theme</strong>
            <div className="ox-theme" role="group" aria-label="Theme">
              {(['Light', 'Dark', 'System'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  data-mode={t}
                  aria-pressed={(prefs.theme ?? 'Light') === t}
                  onClick={() => save({ theme: t })}
                >
                  <i />
                  {t}
                </button>
              ))}
            </div>
          </div>
          <Toggle
            title="Compact lists"
            detail="Fit more contacts and conversations on screen."
            on={!!prefs.compact}
            change={(compact) => save({ compact })}
          />
          <Toggle
            title="Contact drawer"
            detail="Show contact details next to your emails on wide screens."
            on={prefs.contactDrawer !== false}
            change={(contactDrawer) => save({ contactDrawer })}
          />
        </div>
      </div>
      <div className="ox-setting-section">
        <div>
          <h2>Email</h2>
          <p>Sending and reading</p>
        </div>
        <div className="ox-option-list">
          <Toggle
            title="Suggest a sending account"
            detail="Show a suggestion when a contact shares your organization."
            on={prefs.suggestAccount !== false}
            change={(suggestAccount) => save({ suggestAccount })}
          />
          <Toggle
            title="Mark as read on open"
            detail="Clear the unread dot when you open a conversation."
            on={prefs.markRead !== false}
            change={(markRead) => save({ markRead })}
          />
          <Toggle
            title="Reveal decisions on click"
            detail="Keep new offers and declines hidden until you open them."
            on={prefs.revealDecisions !== false}
            change={(revealDecisions) => save({ revealDecisions })}
          />
        </div>
      </div>
      <div className="ox-setting-section">
        <div>
          <h2>Reply sorting</h2>
        </div>
        <div className="ox-option-list">
          <div className="ox-inline">
            <div>
              <strong>Sort incoming replies</strong>
              <small>
                {live
                  ? 'Identify interviews, offers and declines on this device. Questions stay pending.'
                  : 'Keep questions pending. Only offers count as accepted.'}
              </small>
            </div>
            <button
              className="ox-switch"
              role="switch"
              aria-label="Sort incoming replies"
              aria-checked={prefs.sorting}
              onClick={() => save({ sorting: !prefs.sorting })}
            >
              <i />
            </button>
          </div>
          <div className="ox-inline">
            <span>
              <strong>Archive unanswered emails</strong>
              <small>A reply restores the thread. Drafts and reminders stay active.</small>
            </span>
            <Choice
              label="Archive unanswered emails"
              value={String(prefs.archiveDays)}
              align="right"
              onChange={(v) => save({ archiveDays: Number(v) }, Date.now())}
              options={[
                { label: 'Never', value: '0' },
                ...Array.from({ length: 8 }, (_, i) => ({
                  label: i + 7 + ' days',
                  value: String(i + 7)
                }))
              ]}
            />
          </div>
        </div>
      </div>
      {live && (
        <div className="ox-setting-section">
          <div>
            <h2>Contact details</h2>
            <p>Public profiles</p>
          </div>
          <div className="ox-option-list">
            <Toggle
              title="Update from published profiles"
              detail="Check the source page when you open a contact. Keep your own edits."
              on={prefs.autoDetails !== false}
              change={(autoDetails) => save({ autoDetails })}
            />
          </div>
        </div>
      )}
      {live?.sharedDirectory && (
        <div className="ox-setting-section">
          <div>
            <h2>Shared directory</h2>
            <p>Faculty profiles</p>
          </div>
          <div className="ox-option-list">
            <div className="ox-inline">
              <span className="ox-live-help">Manage public profiles you’ve chosen to share.</span>
              <Action size="small" className="push" onClick={() => manage(true)}>
                Manage contributions
              </Action>
            </div>
          </div>
        </div>
      )}
      {window.checkDesktopUpdates && (
        <div className="ox-setting-section">
          <div>
            <h2>App updates</h2>
          </div>
          <div>
            <Action size="small" onClick={window.checkDesktopUpdates}>
              Check for Updates…
            </Action>
          </div>
        </div>
      )}
      {live?.sharedDirectory && directory && <SharedDirectory manage close={() => manage(false)} />}
      {connecting && live && <MailConnector live={live} close={() => setConnecting(false)} />}
      {disconnect && affected && (
        <Modal
          title={'Disconnect ' + service(disconnect) + '?'}
          onClose={() => setDisconnect(undefined)}
        >
          <div className="ox-account-impact">
            <ProviderMark provider={disconnect} />
            <div>
              <strong>{address(disconnect)}</strong>
              <small>
                {count(affected.drafts, 'draft')} · {count(affected.threads, 'conversation')}
              </small>
            </div>
          </div>
          <p>
            Drafts and conversations stay here. Reconnect this address to reply on existing threads.
          </p>
          {!!affected.pinned && (
            <p className="ox-pinned">
              <Glyph name="pin" size={16} />
              {count(affected.pinned, 'contact')} {affected.pinned === 1 ? 'uses' : 'use'} this
              sender for new drafts.
            </p>
          )}
          <div className="ox-modal-foot">
            <Cancel>Keep account</Cancel>
            <Action kind="danger" onClick={() => remove(disconnect)}>
              Disconnect
            </Action>
          </div>
        </Modal>
      )}
    </main>
  )
}
