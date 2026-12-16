import { useRef, useState } from 'react'
import type { DeviceModel } from '../../../preload/spaces'
import type { LiveControls } from './useConnected'
import { Glyph } from './Glyph'
import { Action, Badge, Control, Modal, Cancel } from './UI'
import './models.css'

import { sizeOf, limited, orderedModels } from './modelLabels'
export function Warning({ apple = false }: { apple?: boolean }): React.JSX.Element {
  return (
    <span className="ox-model-warning">
      <Glyph name="caution" size={15} />
      {apple
        ? 'Limited writing support. Check who is offering help and who is asking.'
        : 'Limited writing support. Uses a shorter format. Check the activity against the source.'}
    </span>
  )
}

export function ModelProgress({ live }: { live: LiveControls }): React.JSX.Element | null {
  const progress = live.ai.device.transfer
  if (!progress) return null
  const { phase, bytes, total } = progress
  const prefix =
    phase === 'loading'
      ? 'Loading model…'
      : phase === 'checking'
        ? 'Verifying download'
        : 'Downloading'
  return (
    <div className="ox-transfer">
      <div>
        <span role="status">{prefix}</span>
        {phase !== 'loading' && <span>{Math.floor((bytes / total) * 100)}%</span>}
        <button
          type="button"
          onClick={() => void window.outreachmaxx!.spaces.pauseModel()}
          className="ox-link"
        >
          {phase === 'loading' ? 'Cancel' : 'Pause'}
        </button>
      </div>
      {phase !== 'loading' && <progress aria-label={prefix} value={bytes} max={total} />}
    </div>
  )
}

export function ModelLibrary({
  live,
  expanded = false
}: {
  live: LiveControls
  expanded?: boolean
}): React.JSX.Element | null {
  const { ai, localPending, drafting, setModel, modelError } = live
  const { device, selected } = ai
  const list = useRef<HTMLDivElement>(null)
  const [more, toggle] = useState(expanded)
  const [removing, remove] = useState<DeviceModel>()
  if (!device.supported) return null
  const active = selected?.provider === 'local' ? selected.model : undefined
  const all = orderedModels(device)
  const pick = all.find((m) => m.id === device.recommended)
  // Keep the active model and the recommendation easy to find, even with
  // several downloads. Put transfer controls within view on short screens.
  const priority = [device.transfer?.id, localPending, modelError?.id, active, pick?.id]
  const visible = Array.from(
    new Set([
      ...priority.map((id) => all.find((m) => m.id === id)).filter((m): m is DeviceModel => !!m),
      ...all.filter((m) => m.installed || m.partial || m.damagedBytes !== undefined)
    ])
  )
  const remaining = all.filter((m) => !visible.includes(m))
  const busy = !!(localPending || device.transfer || drafting)
  const used = all.reduce(
    (sum, m) => sum + (m.installed ? m.bytes : (m.damagedBytes ?? 0)) + m.partial,
    0
  )
  function row(m: DeviceModel): React.JSX.Element {
    const current = active === m.id
    const progressing = device.transfer?.id === m.id
    const unavailable = m.ram > device.ram
    const full = !m.installed && m.bytes - m.partial + 1024 ** 3 > device.free
    const low = limited(m)
    const operation = m.installed
      ? current && device.loaded !== m.id
        ? 'Load'
        : 'Use'
      : m.partial
        ? 'Resume'
        : m.damagedBytes !== undefined
          ? 'Download again'
          : 'Download & use'
    return (
      <div className="ox-model-row" key={m.id} data-current={current} data-disabled={unavailable}>
        <div className="ox-model-data">
          <div className="ox-model-title">
            <strong>{m.name}</strong>
            {current ? (
              <Badge tone="blue">Selected</Badge>
            ) : pick === m ? (
              <Badge tone="blue">Recommended</Badge>
            ) : null}
            {m.damagedBytes !== undefined && <Badge tone="amber">Damaged</Badge>}
            {low ? <Badge tone="amber">Limited</Badge> : null}
          </div>
          <small>
            {sizeOf(m.bytes)} · {m.ram} GB RAM
            {!progressing && m.partial > 0
              ? ' · ' + sizeOf(m.partial) + ' saved'
              : device.loaded === m.id
                ? ' · Loaded'
                : m.installed
                  ? ' · On disk'
                  : ''}
          </small>
          {pick === m && !current && (
            <small className="ox-model-why">
              {m.id === 'qwen35-4b'
                ? 'Quick for batches with room for other apps.'
                : m.compact
                  ? 'A lighter download for short drafts.'
                  : 'Fits your available memory and storage.'}
            </small>
          )}
        </div>
        {progressing ? (
          <ModelProgress live={live} />
        ) : (
          <div className="ox-model-buttons">
            {unavailable ? (
              <small>Needs {m.ram} GB RAM</small>
            ) : full ? (
              <small>Low disk space</small>
            ) : current && device.loaded === m.id ? (
              <button
                type="button"
                className="ox-link"
                disabled={busy}
                title="Release memory and keep the model on disk"
                onClick={() => void window.outreachmaxx!.spaces.unloadModel()}
              >
                Unload
              </button>
            ) : (
              <Action
                size="small"
                kind={pick === m && !m.installed ? 'primary' : 'secondary'}
                icon={m.installed ? undefined : 'download'}
                disabled={busy}
                aria-label={operation + ' ' + m.name}
                onClick={() => {
                  if (expanded) list.current?.scrollTo({ top: 0 })
                  void setModel(m.id)
                }}
              >
                {localPending === m.id ? 'Preparing…' : operation}
              </Action>
            )}
            {(m.installed || m.damagedBytes !== undefined || m.partial > 0) && (
              <Control
                size={16}
                icon="trash"
                label={'Remove ' + m.name}
                disabled={busy}
                onClick={() => remove(m)}
              />
            )}
          </div>
        )}
        {modelError?.id === m.id && (
          <p className="ox-live-error" role="alert">
            {modelError.message}
          </p>
        )}
      </div>
    )
  }

  return (
    <div className="ox-local-library" ref={list}>
      <div className="ox-model-device">
        <Glyph name="memory" size={20} />
        <div>
          <strong>
            {device.chip} · {device.ram} GB memory
          </strong>
          <small>
            {used ? sizeOf(used) + ' used by models · ' : ''}
            {sizeOf(device.free)} free on disk
          </small>
        </div>
      </div>
      {!pick && device.models.length > 0 && (
        <small className="ox-live-help">
          {device.ram < 8
            ? 'Local models need at least 8 GB of memory.'
            : 'Free up disk space to download a model.'}
        </small>
      )}
      {visible.map(row)}
      {remaining.length > 0 && (
        <>
          {!expanded && (
            <button
              type="button"
              className="ox-model-browse"
              onClick={() => toggle(!more)}
              aria-expanded={more}
            >
              {more ? 'Hide other models' : 'Browse ' + remaining.length + ' more models'}
              <Glyph name={more ? 'minus' : 'plus'} size={15} />
            </button>
          )}
          {more && <div className="ox-model-more">{remaining.map(row)}</div>}
        </>
      )}
      <small className="ox-live-help">
        Models download from Hugging Face and run on this device. Memory is released after 90
        seconds of inactivity.
      </small>
      {removing && (
        <Modal title={'Remove ' + removing.name + '?'} onClose={() => remove(undefined)}>
          <p>
            This frees{' '}
            {sizeOf(
              (removing.installed ? removing.bytes : (removing.damagedBytes ?? 0)) +
                removing.partial
            )}{' '}
            on this device.
            {removing.id === active ? ' New emails will use manual drafting.' : ''} Your saved
            drafts will stay here.
          </p>
          <div className="ox-modal-foot">
            <Cancel>Keep model</Cancel>
            <Action
              kind="danger"
              onClick={() => {
                remove(undefined)
                void setModel(removing.id, true)
              }}
            >
              Remove model
            </Action>
          </div>
        </Modal>
      )}
    </div>
  )
}
