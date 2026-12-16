import { useEffect, useRef, useState } from 'react'
import type { FreeRoute, ProviderInfo } from '../../../preload/spaces'
import { Choice } from './Controls'
import { Action, Cancel, Modal } from './UI'
import { errorText } from './connected'
import type { LiveControls } from './useConnected'

const id = (route: FreeRoute): string => route.model + '|' + route.endpoint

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
  const [routeList, routes] = useState<FreeRoute[]>()
  const current = live.ai.routerRoute ?? live.ai.selected?.route
  const [model, select] = useState(current ? id(current) : '')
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
      .freeRoutes()
      .then((result) => {
        if (!active) return
        routes(result)
        select((old) =>
          result.some((r) => id(r) === old) ? old : result.length ? id(result[0]) : ''
        )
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
  const chosen = routeList?.find((r) => id(r) === model)
  const canConnect = !!chosen || (!!routeList && mode !== 'saved')
  async function submit(): Promise<void> {
    if (!canConnect || pending.current) return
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
          <p role="status">Checking free models…</p>
        ) : chosen ? (
          <div className="ox-router-model">
            <div className="ox-inline">
              <strong>Free model</strong>
              {routeList.length === 1 ? (
                <span>{chosen.label}</span>
              ) : (
                <Choice
                  label="Free model"
                  value={model}
                  align="right"
                  disabled={busy}
                  options={routeList.map((r) => ({ label: r.label, value: id(r), detail: r.host }))}
                  onChange={select}
                />
              )}
            </div>
            <small className="ox-live-help">
              Hosted by {chosen.host}. One request per draft.{' '}
              {chosen.intermittent
                ? 'Availability is intermittent. If the model is busy, drafting pauses.'
                : 'If the free model is busy, drafting pauses.'}
            </small>
          </div>
        ) : null}
        {!chosen && routeList && mode !== 'saved' && (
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
            No free models meet the drafting requirements right now. Try again later.
          </p>
        )}
        {problem && (
          <p role="alert" className="ox-live-error">
            {problem}
          </p>
        )}
        {!busy && routeList && !chosen && (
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
            <Action kind="primary" type="submit">
              {mode === 'saved'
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
