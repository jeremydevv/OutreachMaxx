import { usd, rates } from './modelLabels'
import { useEffect, useRef, useState } from 'react'
import type { RouterRoute, ProviderInfo } from '../../../preload/spaces'
import { Choice } from './Controls'
import { Action, Cancel, Modal } from './UI'
import { errorText } from './connected'
import type { LiveControls } from './useConnected'

const id = (route: RouterRoute): string => route.model + '|' + route.endpoint

export function RouterConnection({
  live,
  replacing,
  onClose
}: {
  live: LiveControls
  replacing: boolean
  onClose: () => void
}): React.JSX.Element {
  const api = window.outreachmaxx!
  const [routeList, routes] = useState<RouterRoute[]>()
  const current = live.ai.routerRoute ?? live.ai.selected?.route
  const [model, select] = useState(current ? id(current) : '')
  const [paid, setPaid] = useState(!!current?.pricing)
  const [approved, approve] = useState(false)
  const [query, filter] = useState('')
  const [version, retry] = useState(0)
  const [mode, connect] = useState<'browser' | 'key' | 'saved'>(
    replacing || !live.ai.openrouter ? 'browser' : 'saved'
  )
  const [problem, warn] = useState('')
  const [busy, working] = useState(false)
  const key = useRef<HTMLInputElement>(null)
  const pending = useRef(false)
  useEffect(() => {
    let active = true
    void api.spaces
      .routerRoutes()
      .then((result) => {
        if (!active) return
        routes(result)
        approve(false)
      })
      .catch((err) => {
        if (active) {
          routes([])
          warn(errorText(err))
        }
      })
    return () => {
      active = false
    }
  }, [api, version])
  useEffect(
    () => () => {
      if (pending.current) void api.spaces.cancelRouter()
    },
    [api]
  )
  const term = query.trim().toLowerCase()
  const options = (routeList ?? []).filter(
    (r) =>
      !!r.pricing === paid &&
      [r.label, r.host, r.model, r.endpoint].some((v) => v.toLowerCase().includes(term))
  )
  const models = options.filter(
    (r, i) => options.findIndex((other) => other.model === r.model) === i
  )
  const chosen = options.find((r) => id(r) === model) ?? options[0]
  const hosts = options.filter((r) => r.model === chosen?.model)
  const canConnect = !!chosen || (!term && !!routeList && mode !== 'saved')
  function choose(value: string): void {
    select(value)
    approve(false)
    warn('')
  }
  async function submit(): Promise<void> {
    if (!canConnect || pending.current || (chosen?.pricing && !approved)) return
    pending.current = true
    working(true)
    warn('')
    try {
      const credentials =
        mode === 'key'
          ? { key: key.current?.value || '' }
          : mode === 'browser'
            ? { browser: true }
            : {}
      const next: ProviderInfo = await api.spaces.provider(
        chosen
          ? {
              action: 'connect',
              provider: 'openrouter',
              model: chosen.model,
              endpoint: chosen.endpoint,
              host: chosen.host,
              approvedPrice: chosen.pricing,
              ...credentials
            }
          : { action: 'link-router', provider: 'openrouter', ...credentials }
      )
      if (key.current) key.current.value = ''
      live.setAI(next)
      onClose()
    } catch (e) {
      warn(errorText(e))
    } finally {
      pending.current = false
      working(false)
    }
  }
  return (
    <Modal
      title={mode === 'saved' ? 'OpenRouter model' : 'Connect OpenRouter'}
      className="ox-router-modal"
      locked={busy}
      onClose={onClose}
    >
      <form
        className="ox-live-form ox-router"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <p className="ox-live-help">
          OpenRouter requires an account holder aged 18 or older. Selected profile details and
          contact context go to OpenRouter and the model host.
        </p>
        {!routeList ? (
          <p role="status">Checking available models…</p>
        ) : (
          <>
            <div className="ox-router-tabs" role="group" aria-label="Model pricing">
              {[false, true].map((tier) => (
                <button
                  type="button"
                  key={String(tier)}
                  disabled={busy}
                  aria-pressed={tier === paid}
                  onClick={() => {
                    if (paid === tier) return
                    setPaid(tier)
                    filter('')
                    choose(current && !!current.pricing === tier ? id(current) : '')
                  }}
                >
                  {tier ? 'Paid' : 'Free'}
                  <small>
                    {
                      new Set(routeList.filter((r) => !!r.pricing === tier).map((r) => r.model))
                        .size
                    }
                  </small>
                </button>
              ))}
            </div>
            {!!routeList.some((r) => !!r.pricing === paid) &&
              (paid || models.length > 6 || query) && (
                <input
                  type="search"
                  aria-label="Search OpenRouter models"
                  placeholder="Search models or providers"
                  value={query}
                  autoComplete="off"
                  disabled={busy}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.preventDefault()
                  }}
                  onChange={(e) => {
                    filter(e.target.value)
                    choose('')
                  }}
                />
              )}
            {chosen && (
              <div className="ox-router-model">
                <div className="ox-router-row">
                  <strong>Model</strong>
                  {models.length > 1 ? (
                    <Choice
                      label="OpenRouter model"
                      value={chosen.model}
                      disabled={busy}
                      align="right"
                      options={models.map((r) => ({
                        value: r.model,
                        label: r.label,
                        detail: r.model
                      }))}
                      onChange={(value) => {
                        const found = models.find((r) => r.model === value)
                        if (found) choose(id(found))
                      }}
                    />
                  ) : (
                    <span>{chosen.label}</span>
                  )}
                </div>
                <div className="ox-router-row">
                  <strong>Host</strong>
                  {hosts.length > 1 ? (
                    <Choice
                      label="OpenRouter host"
                      value={id(chosen)}
                      disabled={busy}
                      align="right"
                      options={hosts.map((r) => ({
                        label: r.host,
                        value: id(r),
                        detail: r.endpoint + (r.pricing ? ' · ' + rates(r.pricing) : '')
                      }))}
                      onChange={choose}
                    />
                  ) : (
                    <span>{chosen.host}</span>
                  )}
                </div>
                {chosen.pricing && (
                  <dl className="ox-router-prices">
                    <div>
                      <dt>Input</dt>
                      <dd>{usd(chosen.pricing.input)}</dd>
                    </div>
                    <div>
                      <dt>Output</dt>
                      <dd>{usd(chosen.pricing.output)}</dd>
                    </div>
                    <small>USD per million tokens</small>
                  </dl>
                )}
                <small className="ox-live-help">
                  {chosen.intermittent ? 'Intermittent availability. ' : ''}
                  One request per draft. If the host is busy, drafting pauses.
                </small>
              </div>
            )}
            {chosen?.pricing && (
              <label className="ox-router-approval">
                <input
                  type="checkbox"
                  checked={approved}
                  disabled={busy}
                  required
                  onChange={(e) => approve(e.target.checked)}
                />
                <span>Allow paid requests at these rates using my OpenRouter credits.</span>
              </label>
            )}
          </>
        )}
        {!chosen && !term && routeList && mode !== 'saved' && (
          <p className="ox-live-help">
            You can connect your account now. Your current drafting choice will stay in place.
          </p>
        )}
        {mode === 'key' && (
          <label className="ox-field">
            OpenRouter key
            <input
              type="password"
              maxLength={4096}
              required
              ref={key}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              disabled={busy}
            />
          </label>
        )}
        {busy && (
          <p className="ox-live-help" role="status">
            {mode === 'browser'
              ? 'Finish connecting in your browser.'
              : 'Checking your connection…'}
          </p>
        )}
        {routeList && !chosen && !problem && !busy && (
          <p role="status" className="ox-live-help">
            {term
              ? 'No matches. Try a model name or clear the search.'
              : paid
                ? 'No paid models meet the current requirements.'
                : 'No free models meet the current requirements.'}
          </p>
        )}
        {problem && (
          <p role="alert" className="ox-live-error">
            {problem}
          </p>
        )}
        {!busy && !term && routeList && (!chosen || !!problem) && (
          <button
            type="button"
            className="ox-link"
            onClick={() => {
              warn('')
              routes(undefined)
              retry((v) => v + 1)
            }}
          >
            Check again
          </button>
        )}
        {routeList && mode !== 'saved' && !busy && (
          <div className="ox-inline">
            <button
              type="button"
              className="ox-link"
              onClick={() => {
                warn('')
                connect(mode === 'browser' ? 'key' : 'browser')
                if (mode === 'browser') requestAnimationFrame(() => key.current?.focus())
              }}
            >
              {mode === 'browser' ? 'Use an API key' : 'Connect in browser'}
            </button>
            {mode === 'key' && (
              <button
                type="button"
                className="ox-link"
                onClick={() => void api.openProviderHelp('openrouter')}
              >
                Get an API key ↗
              </button>
            )}
          </div>
        )}
        <div className="ox-modal-foot">
          {busy ? (
            <Action type="button" onClick={() => void api.spaces.cancelRouter()}>
              Cancel connection
            </Action>
          ) : (
            <Cancel>Cancel</Cancel>
          )}
          {canConnect && !busy && (
            <Action kind="primary" type="submit" disabled={!!chosen?.pricing && !approved}>
              {chosen?.pricing && mode === 'saved'
                ? 'Use paid model'
                : mode === 'saved'
                  ? 'Use this model'
                  : mode === 'browser'
                    ? 'Connect in browser'
                    : 'Verify and save'}
            </Action>
          )}
        </div>
      </form>
    </Modal>
  )
}
