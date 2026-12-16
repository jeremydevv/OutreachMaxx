import { limited, modelName } from './modelLabels'
import { useEffect, useRef, useState } from 'react'
import { connected, errorText, makePersonalDraft, priorDrafts, writingRevision } from './connected'
import type { Contact, Draft } from './model'
import { AIConnection } from './LiveConnections'
import { Warning } from './LocalModels'
import type { LiveControls } from './useConnected'
import { useWorkspace } from './useWorkspace'
import { Action, Cancel, Control, Modal } from './UI'

type Comparison = {
  revision: string
  result?: Draft
  error?: string
}

export function DraftModel({ p, live }: { p: Contact; live: LiveControls }): React.JSX.Element {
  const { space, data, patch } = useWorkspace()
  const [busy, setBusy] = useState(false)
  const [comparison, compare] = useState<Comparison>()
  const pending = useRef<symbol | undefined>(undefined)
  const ai = live.ai
  const selected = ai.selected
  const current = p.draft!
  const revision = (): string => JSON.stringify([writingRevision(p, space, data), selected])
  const stale = !!comparison && comparison.revision !== revision()
  const low =
    selected?.provider === 'local' &&
    ai.device.models.some((m) => m.id === selected.model && limited(m))
  useEffect(
    () => () => {
      if (!pending.current) return
      pending.current = undefined
      void connected()?.cancelDrafting()
    },
    []
  )
  function close(): void {
    if (pending.current) {
      pending.current = undefined
      void connected()?.cancelDrafting()
    }
    compare(undefined)
  }
  async function suggest(): Promise<void> {
    const api = connected()
    if (!selected || pending.current || !api || busy || live.drafting) return
    const task = Symbol()
    const origin = revision()
    pending.current = task
    compare({ revision: origin })
    try {
      // Prior messages stay inside the app for duplicate detection.
      const previous = priorDrafts(data).filter((b) => b !== current.body)
      if (current.body.trim()) previous.push(current.body)
      const result = await makePersonalDraft(api, p, space, data, previous, selected, true)
      if (pending.current === task) compare({ revision: origin, result })
    } catch (error) {
      if (pending.current === task) compare({ revision: origin, error: errorText(error) })
    } finally {
      if (pending.current === task) pending.current = undefined
    }
  }
  function apply(): void {
    if (stale || !comparison?.result) return
    const { subject, body } = comparison.result
    patch(p.id, { draft: { ...current, subject, body } })
    compare(undefined)
  }
  const proposal = comparison?.result
  return (
    <div className="ox-draft-model">
      <AIConnection live={live} quick onBusy={setBusy} />
      {selected && (
        <Control
          icon="repeat"
          size={16}
          label="Try another draft"
          disabled={busy || !!live.drafting || !!live.localPending || !!ai.device.transfer}
          onClick={() => void suggest()}
        />
      )}
      {comparison && (
        <Modal title="Compare drafts" onClose={close} className="ox-compare">
          <div className="ox-versions">
            <section>
              <h3>Current draft</h3>
              <strong>{current.subject}</strong>
              <p>{current.body || 'This draft is empty.'}</p>
            </section>
            <section>
              <h3>{modelName(ai)}</h3>
              {stale ? (
                <p role="alert">The draft or contact changed. Close this window and try again.</p>
              ) : comparison.error ? (
                <p role="alert">{comparison.error}</p>
              ) : proposal ? (
                <>
                  <strong>{proposal.subject}</strong>
                  <p>{proposal.body}</p>
                </>
              ) : (
                <p role="status">Writing another version for {p.name}…</p>
              )}
            </section>
          </div>
          {!stale && (low || selected?.provider === 'apple') && (
            <Warning apple={selected?.provider === 'apple'} />
          )}
          <div className="ox-modal-foot">
            <Cancel>
              {proposal
                ? 'Keep current draft'
                : comparison.error || stale
                  ? 'Close'
                  : 'Stop writing'}
            </Cancel>
            {proposal && !stale && (
              <Action kind="primary" onClick={apply}>
                Use new draft
              </Action>
            )}
          </div>
        </Modal>
      )}
    </div>
  )
}
