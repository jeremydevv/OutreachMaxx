import { AccountSignIn } from '../onboarding/AccountSignIn'
import { limited, modelName, orderedModels, sizeOf } from './modelLabels'
import { useEffect, useRef, useState } from 'react'
import { RouterConnection } from './RouterConnection'
import { ModelLibrary, Warning, ModelProgress } from './LocalModels'
import type { KeyProvider, ProviderChange } from '../../../preload/spaces'
import { errorText, accountChange, providerNames as names } from './connected'
import { providers, service, address } from './model'
import { Action, Cancel, Modal, Badge, Popup } from './UI'
import { ProviderMark } from './Settings'
import { Glyph } from './Glyph'
import { Choice } from './Controls'
import { useWorkspace } from './useWorkspace'
import type { LiveControls } from './useConnected'

const appleLabel = {
  available: 'Built in · Limited',
  preparing: 'Downloading',
  disabled: 'Turn on in Settings',
  unavailable: 'Check availability',
  unsupported: 'Unsupported'
}
const appleHelp = {
  available:
    'Writes a subject and question on this device. Your selected background stays in your own words.',
  preparing: 'Apple Intelligence is downloading. Check again when the download finishes.',
  disabled: 'Turn on Apple Intelligence in System Settings to draft on this device.',
  unsupported: 'Apple Intelligence requires a supported device and operating system.',
  unavailable: 'Check Apple Intelligence in System Settings or switch to manual drafting.'
}
export function AIConnection({
  live,
  onBusy,
  setup = false,
  quick = false
}: {
  live: LiveControls
  setup?: boolean
  quick?: boolean
  onBusy?: (busy: boolean) => void
}): React.JSX.Element {
  const { ai, setAI } = live
  const { device } = ai
  const [library, showLibrary] = useState(false)
  const local = device.models.find(
    (m) => ai.selected?.provider === 'local' && m.id === ai.selected.model
  )
  const installed = orderedModels(device).filter((m) => m.installed)
  const recommended = device.models.find((m) => m.id === device.recommended && !m.installed)
  const progress = device.transfer
  const task = !!(live.localPending || progress)
  const api = window.outreachmaxx!
  const [editing, edit] = useState<'openai' | 'anthropic'>()
  const [removing, remove] = useState<KeyProvider>()
  const [router, showRouter] = useState<'connect' | 'replace'>()
  const [error, warn] = useState('')
  const [busy, working] = useState(false)
  const [auth, waiting] = useState(false)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    onBusy?.(busy || auth || task)
    return () => onBusy?.(false)
  }, [onBusy, auth, busy, task])
  async function change(input: ProviderChange): Promise<void> {
    working(true)
    warn('')
    try {
      const next = await api.spaces.provider(input)
      setAI(next)
      if (ref.current) ref.current.value = ''
      edit(undefined)
      remove(undefined)
    } catch (e) {
      warn(errorText(e))
    } finally {
      working(false)
    }
  }
  useEffect(() => {
    if (!auth) return
    return api.onAuthEvent((event) => {
      waiting(false)
      if (event.type === 'connected') void change({ action: 'connect', provider: 'chatgpt' })
      else if (event.type === 'error') warn(event.message)
    })
  })
  async function select(key: string): Promise<void> {
    warn('')
    if (key === 'recommended' && recommended) {
      showLibrary(true)
      await live.setModel(recommended.id)
      return
    }
    if (key === 'library') {
      showLibrary(true)
      return
    }
    if (key.startsWith('local:')) {
      await live.setModel(key.slice(6))
      return
    }
    if (key === 'manual') return change({ action: 'manual' })
    if (key === 'router-options') {
      showRouter('connect')
      return
    }
    if (key === 'openrouter') {
      const saved = ai.routerRoute
      if (ai.openrouter && saved && ai.selected?.provider !== 'openrouter') {
        await change({
          action: 'connect',
          provider: 'openrouter',
          model: saved.model,
          endpoint: saved.endpoint,
          host: saved.host
        })
        return
      }
      showRouter('connect')
      return
    }
    if (key === 'apple') return change({ action: 'connect', provider: 'apple' })
    if (key !== 'chatgpt' && key !== 'anthropic' && key !== 'openai') return
    const provider = key
    if (provider === 'chatgpt' && !ai.chatgpt) {
      waiting(true)
      try {
        const result = await api.startChatGPT()
        if (!result.ok) {
          waiting(false)
          warn(result.message)
        }
      } catch (e) {
        warn(errorText(e))
        waiting(false)
      }
    } else if (provider !== 'chatgpt' && !ai[provider]) edit(provider)
    else if (provider === 'chatgpt') await change({ action: 'connect', provider })
    else await change({ action: 'connect', provider })
  }
  const provider = ai.selected?.provider
  const onDevice = provider === 'local' || provider === 'apple'
  const suggested = device.models.find((m) => m.id === device.recommended)
  const route = ai.selected?.route
  const title = !provider
    ? 'Choose a model'
    : onDevice || provider === 'openrouter'
      ? modelName(ai)
      : names[provider]
  const detail = !provider
    ? device.supported || ai.apple !== 'unsupported'
      ? 'On this device or in the cloud'
      : 'Write by hand or connect a provider'
    : onDevice
      ? 'On this device' + (local && device.loaded === local.id ? ' · Loaded' : '')
      : provider === 'openrouter'
        ? ['OpenRouter', route?.host, 'Free'].filter(Boolean).join(' · ')
        : provider === 'chatgpt'
          ? 'Connected plan'
          : ai.selected?.model
  return (
    <div className={quick ? 'ox-quick-model' : 'ox-live-provider ox-ai-setup'}>
      {!quick && !setup && <h3 className="ox-model-section">Default model</h3>}
      <div className="ox-inline">
        {quick && progress ? (
          <Action
            icon="download"
            kind="secondary"
            size="small"
            aria-label="View model progress"
            onClick={() => showLibrary(true)}
          >
            {progress.phase === 'loading'
              ? 'Loading model…'
              : (progress.phase === 'checking' ? 'Verifying ' : 'Downloading ') +
                Math.floor((100 * progress.bytes) / progress.total) +
                '%'}
          </Action>
        ) : (
          <Choice
            label={quick ? 'Drafting model' : 'AI provider'}
            className="ox-model-picker"
            summary={
              !quick && (
                <>
                  <span className="ox-model-symbol">
                    <Glyph name={onDevice ? 'memory' : 'wand'} size={22} />
                  </span>
                  <span className="ox-model-description">
                    <strong>{title}</strong>
                    <small>{detail}</small>
                  </span>
                </>
              )
            }
            icon={
              quick
                ? provider === 'apple' || (local && limited(local))
                  ? 'caution'
                  : provider === 'local'
                    ? 'memory'
                    : undefined
                : undefined
            }
            align="right"
            value={provider === 'local' ? 'local:' + ai.selected?.model : (provider ?? 'manual')}
            disabled={auth || busy || task || !!live.drafting}
            options={[
              { value: 'manual', label: 'Without AI', icon: 'edit' },
              ...(provider === 'local' && !local?.installed
                ? [
                    {
                      value: 'local:' + ai.selected!.model,
                      label: local?.name ?? 'Local model unavailable',
                      detail: local ? 'Download required' : 'Choose a new model',
                      group: 'On this device',
                      icon: 'caution' as const,
                      disabled: true
                    }
                  ]
                : []),
              ...installed.map((m) => ({
                value: 'local:' + m.id,
                label: m.name,
                group: 'On this device',
                icon: limited(m) ? ('caution' as const) : ('memory' as const),
                detail: limited(m)
                  ? 'Limited'
                  : device.loaded === m.id
                    ? 'Loaded'
                    : device.recommended === m.id
                      ? 'Recommended'
                      : 'Downloaded'
              })),
              ...(recommended
                ? [
                    {
                      value: 'recommended',
                      label:
                        (recommended.partial ? 'Resume ' : 'Download & use ') + recommended.name,
                      icon: 'download' as const,
                      group: 'On this device',
                      detail:
                        sizeOf(recommended.bytes) +
                        (recommended.compact ? ' · Limited' : ' · Recommended')
                    }
                  ]
                : []),
              ...(device.supported
                ? [
                    {
                      value: 'library',
                      label: 'Manage local models',
                      icon: 'download' as const,
                      group: 'On this device',
                      detail: device.models.length + ' models'
                    }
                  ]
                : []),
              ...(ai.apple !== 'unsupported' || provider === 'apple'
                ? [
                    {
                      value: 'apple',
                      label: names.apple,
                      group: 'On this device',
                      icon: 'caution' as const,
                      detail: appleLabel[ai.apple],
                      disabled: ai.apple === 'unsupported'
                    }
                  ]
                : []),
              ...(['chatgpt', 'openrouter', 'openai', 'anthropic'] as const)
                .filter((key) => !quick || ai[key])
                .map((key) => ({
                  value: key,
                  group: 'Cloud',
                  label:
                    key === 'openrouter' && ai.routerRoute
                      ? 'OpenRouter · ' + ai.routerRoute.label
                      : names[key],
                  detail:
                    key === 'openrouter'
                      ? ai[key]
                        ? ai.routerRoute?.host
                          ? ai.routerRoute.host + ' · Free'
                          : 'Free only'
                        : 'Free models · 18+'
                      : key === 'chatgpt'
                        ? ai[key]
                          ? 'Plan'
                          : 'Sign in'
                        : ai[key]
                          ? 'API billing · up to 3 calls'
                          : 'API key'
                })),
              ...(provider === 'openrouter' || (ai.openrouter && ai.routerRoute && setup)
                ? [
                    {
                      value: 'router-options',
                      label: 'Choose an OpenRouter model',
                      icon: 'sliders' as const,
                      group: 'Cloud'
                    }
                  ]
                : [])
            ]}
            onChange={(key) => void select(key)}
          />
        )}
      </div>
      {library && (
        <Modal title="Local models" className="ox-model-dialog" onClose={() => showLibrary(false)}>
          <ModelLibrary live={live} expanded />
          <div className="ox-modal-foot">
            <Cancel>Done</Cancel>
          </div>
        </Modal>
      )}
      {setup && !provider && suggested && !busy && !task && !auth && !library && (
        <div className="ox-mac-suggestion">
          <Glyph name="memory" size={18} />
          <span>
            <strong>{suggested.name}</strong>
            <small>
              Recommended for this device
              {suggested.installed ? '' : ' · ' + sizeOf(suggested.bytes)}
            </small>
          </span>
          <Action
            size="small"
            onClick={() =>
              void select(suggested.installed ? 'local:' + suggested.id : 'recommended')
            }
          >
            {suggested.installed ? 'Use model' : suggested.partial ? 'Resume' : 'Download'}
          </Action>
        </div>
      )}
      {!quick &&
        (auth ? (
          <div className="ox-inline">
            <small>Finish signing in with your browser.</small>
            <Action
              size="small"
              onClick={() => {
                waiting(false)
                void api.cancelChatGPT()
              }}
            >
              Cancel
            </Action>
          </div>
        ) : busy ? (
          <small role="status">Checking connection…</small>
        ) : !provider || (local?.installed && provider === 'local') ? null : (
          <small className="ox-live-help" role="status">
            {provider === 'local' ? (
              local?.installed ? (
                modelName(ai) + ' runs on this device.'
              ) : (
                'This model is missing. Download it again or choose another model.'
              )
            ) : provider === 'apple' ? (
              appleHelp[ai.apple]
            ) : provider === 'openrouter' ? (
              <>
                Selected profile details and contact context go to the model host.
                {route?.intermittent && ' Availability varies.'}
              </>
            ) : provider ? (
              'Selected profile details and contact context go to ' +
              names[provider] +
              (provider === 'chatgpt'
                ? '.'
                : ' for up to three requests per draft. API charges apply.')
            ) : (
              'Write your own emails or choose a provider for first drafts.'
            )}
          </small>
        ))}
      {!quick && (provider === 'apple' || (local && limited(local))) && (
        <Warning apple={provider === 'apple'} />
      )}
      {!quick && onBusy && task && !library && <ModelProgress live={live} />}
      {!quick && provider === 'apple' && ai.apple !== 'available' && (
        <button
          className="ox-link"
          disabled={busy}
          onClick={() =>
            void api.spaces
              .providers()
              .then(setAI)
              .catch((e) => warn(errorText(e)))
          }
        >
          Check again
        </button>
      )}
      {router && (
        <RouterConnection
          live={live}
          replacing={router === 'replace'}
          onClose={() => showRouter(undefined)}
        />
      )}
      {!quick && !setup && (ai.openai || ai.openrouter || ai.anthropic) && (
        <div className="ox-connections-list">
          <h3 className="ox-model-section">Connected services</h3>
          {(['openrouter', 'openai', 'anthropic'] as const)
            .filter((k) => ai[k])
            .map((k) => (
              <div className="ox-service" key={k}>
                <span className="ox-service-name">{names[k]}</span>
                <Badge tone={provider === k ? 'blue' : 'gray'}>
                  {provider === k ? 'In use' : 'Connected'}
                </Badge>
                {k === 'openrouter' && (
                  <Action
                    size="small"
                    disabled={busy || auth || task || !!live.drafting}
                    onClick={() => {
                      warn('')
                      showRouter('connect')
                    }}
                  >
                    {provider === k ? 'Change model' : 'Choose model'}
                  </Action>
                )}
                <Popup
                  align="right"
                  label={names[k] + ' options'}
                  buttonClass="ox-control"
                  trigger={<Glyph name="dots" size={19} />}
                >
                  {(close) => (
                    <>
                      <button
                        type="button"
                        className="ox-menu-item"
                        disabled={busy || auth || task || !!live.drafting}
                        onClick={() => {
                          close()
                          warn('')
                          if (k === 'openrouter') showRouter('replace')
                          else edit(k)
                        }}
                      >
                        Replace key
                      </button>
                      <button
                        type="button"
                        className="ox-menu-item ox-danger"
                        disabled={busy || auth || task || !!live.drafting}
                        onClick={() => {
                          close()
                          warn('')
                          remove(k)
                        }}
                      >
                        Remove
                      </button>
                    </>
                  )}
                </Popup>
              </div>
            ))}
        </div>
      )}
      {error && !editing && !removing && (
        <p role="alert" className="ox-live-error">
          {error}
        </p>
      )}
      {editing && (
        <Modal
          title={'Connect ' + names[editing]}
          locked={busy}
          onClose={() => {
            edit(undefined)
            warn('')
          }}
        >
          <form
            className="ox-live-form"
            onSubmit={(e) => {
              e.preventDefault()
              if (!busy)
                void change({ action: 'connect', provider: editing, key: ref.current?.value || '' })
            }}
          >
            <label className="ox-field">
              {names[editing]} key
              <input
                type="password"
                data-initial=""
                maxLength={4096}
                required
                ref={ref}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                placeholder={editing === 'anthropic' ? 'sk-ant-…' : 'sk-…'}
              />
            </label>
            <p className="ox-live-help">
              Your key is stored on this device. {names[editing]} bills API usage separately.
            </p>
            <button
              className="ox-link"
              type="button"
              onClick={() => void api.openProviderHelp(editing)}
            >
              Get an API key ↗
            </button>
            {error && (
              <p role="alert" className="ox-live-error">
                {error}
              </p>
            )}
            <div className="ox-modal-foot">
              <Cancel>Cancel</Cancel>
              <Action kind="primary" type="submit" disabled={busy}>
                {busy ? 'Verifying…' : 'Verify and save'}
              </Action>
            </div>
          </form>
        </Modal>
      )}
      {removing && (
        <Modal
          locked={busy}
          title={'Remove ' + names[removing] + ' key?'}
          onClose={() => remove(undefined)}
        >
          <p>This removes the key from this device. Saved drafts stay in your Spaces.</p>
          {error && (
            <p role="alert" className="ox-live-error">
              {error}
            </p>
          )}
          <div className="ox-modal-foot">
            <Cancel>Keep key</Cancel>
            <Action
              kind="danger"
              disabled={busy}
              onClick={() => void change({ action: 'remove', provider: removing })}
            >
              Remove key
            </Action>
          </div>
        </Modal>
      )}
    </div>
  )
}

export function MailConnector({
  live,
  close
}: {
  live: LiveControls
  close?: () => void
}): React.JSX.Element {
  const [pending, busy] = useState('')
  const [problem, warn] = useState('')
  const [setup, choose] = useState<'Gmail' | 'Outlook'>()
  const [notice, showNotice] = useState(false)
  const [options, setOptions] = useState<Awaited<ReturnType<typeof api.getEmailStatus>>>()
  const [available, setAvailable] = useState<{ gmail: boolean; outlook: boolean }>()
  const api = window.outreachmaxx!
  const { notify } = useWorkspace()
  const active = useRef(false)
  const lifetime = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    api
      .getEmailStatus()
      .then((s) => {
        if (!controller.signal.aborted) {
          setOptions(s)
          setAvailable(s.available)
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          warn(
            'Cannot check mail settings. Unlock your system credential store and reopen the app.'
          )
      })
    return () => {
      controller.abort()
      if (active.current) void api.cancelEmailConnection()
    }
  }, [api])
  async function link(p: 'Gmail' | 'Outlook', form?: HTMLFormElement): Promise<void> {
    if (active.current) return
    const provider = p === 'Gmail' ? 'gmail' : 'outlook'
    warn('')
    if (!form && !available?.[provider]) {
      choose(p)
      return
    }
    const request = lifetime.current
    if (!request || request.signal.aborted) return
    active.current = true
    busy(p)
    try {
      if (form) {
        const data = new FormData(form)
        await api.configureEmail(provider, {
          clientId: String(data.get('clientId') || ''),
          ...(provider === 'gmail' ? { clientSecret: String(data.get('clientSecret') || '') } : {})
        })
        form.reset()
        if (request.signal.aborted) return
        const status = await api.getEmailStatus()
        setAvailable(status.available)
        setOptions(status)
        choose(undefined)
      }
      await api.deskAction({ type: 'connectOauth', provider })
      if (request.signal.aborted) return
      await live.refresh()
      if (request.signal.aborted) return
      notify({ text: p + ' connected' })
      close?.()
    } catch (e) {
      if (!request.signal.aborted) warn(errorText(e))
    } finally {
      active.current = false
      if (!request.signal.aborted) busy('')
    }
  }
  const content = notice ? (
    <div className="ox-live-form">
      <strong>Connect Gmail with OutreachMaxx</strong>
      <p className="ox-live-help">
        To connect and renew access, our service briefly processes your Google authorization code
        and tokens over HTTPS. We don’t log or store them on our servers. Mail goes directly between
        Google and this device.
      </p>
      <button
        className="ox-link"
        type="button"
        onClick={() => {
          showNotice(false)
          choose('Gmail')
        }}
      >
        Use your own Gmail app for a direct connection
      </button>
      <div className="ox-modal-foot">
        <Action onClick={() => showNotice(false)}>Back</Action>
        <AccountSignIn mode="gmail">
          <Action
            kind="primary"
            onClick={() => {
              showNotice(false)
              void link('Gmail')
            }}
          >
            Continue to Google
          </Action>
        </AccountSignIn>
      </div>
    </div>
  ) : setup ? (
    <form
      className="ox-live-form"
      onSubmit={(e) => {
        e.preventDefault()
        void link(setup, e.currentTarget)
      }}
    >
      <div className="ox-inline">
        <ProviderMark provider={setup} />
        <strong>Set up {setup}</strong>
      </div>
      <p className="ox-live-help">
        {setup === 'Gmail'
          ? 'Use the credentials for a Google desktop app with the Gmail API enabled. You’ll sign in to your mailbox in the browser.'
          : 'Use a Microsoft desktop app registered with the redirect URI http://localhost. You’ll sign in to your mailbox in the browser.'}
      </p>
      <label className="ox-field">
        {setup === 'Gmail' ? 'Desktop client ID' : 'Application (client) ID'}
        <input name="clientId" autoComplete="off" spellCheck={false} required maxLength={280} />
      </label>
      {setup === 'Gmail' && (
        <label className="ox-field">
          Desktop client secret
          <input
            type="password"
            name="clientSecret"
            autoComplete="off"
            spellCheck={false}
            required
            maxLength={4096}
          />
        </label>
      )}
      <button
        className="ox-link"
        type="button"
        onClick={() =>
          void api
            .openProviderHelp(setup === 'Gmail' ? 'gmail' : 'outlook')
            .catch(() => warn('Open the email setup instructions in the GitHub project guide.'))
        }
      >
        How to register a desktop app ↗
      </button>
      {problem && (
        <p role="alert" className="ox-live-error">
          {problem}
        </p>
      )}
      <div className="ox-modal-foot">
        <Action
          disabled={!!pending}
          type="button"
          onClick={() => {
            warn('')
            choose(undefined)
          }}
        >
          Back
        </Action>
        <Action kind="primary" type="submit" disabled={!!pending}>
          {pending ? 'Saving…' : 'Save and connect'}
        </Action>
      </div>
    </form>
  ) : (
    <div className="ox-live-form">
      {providers.map((p) => {
        const ready = available?.[p === 'Gmail' ? 'gmail' : 'outlook']
        return (
          <button
            className="ox-provider-choice"
            key={p}
            type="button"
            disabled={!!pending || !available}
            onClick={() =>
              p === 'Gmail' && options?.managed?.gmail && !options.custom?.gmail
                ? showNotice(true)
                : void link(p)
            }
          >
            <ProviderMark provider={p} />
            <strong>
              {pending === p
                ? 'Waiting for ' + p + '…'
                : (ready || !available ? 'Connect ' : 'Set up ') + p}
            </strong>
            <span className="push" aria-hidden="true">
              {ready ? '↗' : '→'}
            </span>
          </button>
        )
      })}
      {pending ? (
        <div className="ox-inline">
          <span>Choose an account in your browser.</span>
          <Action size="small" onClick={() => void api.cancelEmailConnection()}>
            Cancel connection
          </Action>
        </div>
      ) : available && (available.gmail || available.outlook) ? (
        <div className="ox-inline">
          {providers.map((p) => {
            const id = p === 'Gmail' ? 'gmail' : 'outlook'
            if (!options?.managed?.[id] || !options.custom?.[id]) return null
            return (
              <button
                type="button"
                key={p}
                className="ox-link"
                onClick={async () => {
                  try {
                    await api.configureEmail(id, null)
                    const status = await api.getEmailStatus()
                    setOptions(status)
                    setAvailable(status.available)
                    warn('')
                  } catch (e) {
                    warn(errorText(e))
                  }
                }}
              >
                Switch {p} back to OutreachMaxx
              </button>
            )
          })}
          {providers.map(
            (p) =>
              available[p === 'Gmail' ? 'gmail' : 'outlook'] && (
                <button
                  key={p}
                  type="button"
                  className="ox-link"
                  onClick={() => {
                    warn('')
                    choose(p)
                  }}
                >
                  Use your own {p} app
                </button>
              )
          )}
        </div>
      ) : null}
      {problem && (
        <p role="alert" className="ox-live-error">
          {problem}
        </p>
      )}
    </div>
  )
  return close ? (
    <Modal title="Add email account" onClose={close}>
      {content}
    </Modal>
  ) : (
    content
  )
}
export function MailSetup({
  live,
  next,
  back
}: {
  live: LiveControls
  next: () => void
  back: () => void
}): React.JSX.Element {
  const { data, notify } = useWorkspace()
  const accounts = data.prefs.accounts
  return (
    <>
      <p>Connect the addresses you’ll send from. You can also set this up later.</p>
      {accounts.map((a) => (
        <div className="ox-account-row" key={a}>
          <ProviderMark provider={a} />
          <div>
            <strong>{service(a)}</strong>
            <small>{address(a)}</small>
          </div>
          {a === data.prefs.sender ? (
            <Badge tone="blue">Default</Badge>
          ) : (
            <button
              className="ox-link"
              onClick={() =>
                void accountChange(live, 'defaultAccount', a).catch((e) =>
                  notify({ text: errorText(e) })
                )
              }
            >
              Make default
            </button>
          )}
        </div>
      ))}
      <MailConnector live={live} />
      <div className="ox-modal-foot">
        <Action onClick={back}>Back</Action>
        <Action kind="primary" tail="arrowRight" onClick={next}>
          {accounts.length ? 'Continue' : 'Set up email later'}
        </Action>
      </div>
    </>
  )
}
