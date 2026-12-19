import { DraftModel } from './DraftModel'
import { Choice, Disclosure } from './Controls'
import { AttachmentPicker } from './AttachmentPicker'
import { useEffect, useMemo, useRef, useState, useEffectEvent } from 'react'
import {
  connected as desktopApi,
  envelope,
  errorText,
  prepareReview,
  reviewContacts
} from './connected'
import {
  service,
  suggestedSender,
  address,
  count,
  canApproveContact,
  draftReady,
  lastMessage,
  type Contact,
  type Draft,
  type AccountId
} from './model'
import { Glyph } from './Glyph'
import { Cancel, Action, Badge, Control, Modal } from './UI'
import { useWorkspace } from './useWorkspace'

export function DraftEditor({
  p,
  selected,
  review,
  next,
  syncMail,
  syncing,
  hasNext
}: {
  p: Contact
  selected: Contact[]
  review: () => void
  next: () => void
  syncMail: () => Promise<void>
  syncing: boolean
  hasNext: boolean
}): React.JSX.Element {
  const { data, patch, go, notify, space, live } = useWorkspace()
  const d = p.draft!
  const [discard, setDiscard] = useState(false)
  const [attaching, openPicker] = useState(false)
  function edit(change: Partial<Draft>): void {
    patch(p.id, { draft: { ...d, ...change } })
  }
  const valid = draftReady(p, data.prefs)
  const reply = p.messages.length > 0
  const connected = data.prefs.accounts.includes(d.sender)
  const previous = p.messages.at(-1)
  const recommended =
    data.prefs.suggestAccount !== false ? suggestedSender(p, data.prefs.accounts) : undefined
  return (
    <div className="ox-editor" role="region" aria-label={reply ? 'Reply' : 'Draft'}>
      <div className="ox-envelope">
        <div>
          <span>To</span>
          <strong title={p.name}>{p.name}</strong>
          <span className="ox-address" title={p.email}>
            &lt;{p.email}&gt;
          </span>
          <small className="push ox-draft-saved">
            <Glyph name={live?.saving ? 'clock' : 'check'} size={15} />{' '}
            {live?.saveError ? 'Unsaved' : live?.saving ? 'Saving…' : 'Saved'}
          </small>
          {!d.held && (
            <Control label="Discard draft" icon="trash" onClick={() => setDiscard(true)} />
          )}
        </div>
        <div>
          <span>From</span>
          <Choice
            label="Sending account"
            value={d.sender}
            disabled={d.held || reply || !data.prefs.accounts.length}
            onChange={(v) =>
              patch(p.id, { sender: v as AccountId, draft: { ...d, sender: v as AccountId } })
            }
            options={[
              ...(!connected
                ? [
                    {
                      value: d.sender,
                      label:
                        d.sender && !d.sender.endsWith(':')
                          ? address(d.sender) + ' · Disconnected'
                          : 'Choose an account',
                      disabled: true
                    }
                  ]
                : []),
              ...data.prefs.accounts.map((a) => ({
                value: a,
                label: data.profile.name + ' · ' + address(a),
                detail:
                  service(a) +
                  (a === data.prefs.sender ? ' · Default' : '') +
                  (a === recommended ? ' · ' + p.org : '')
              }))
            ]}
          />
        </div>
        <label>
          <span>Subject</span>
          <input
            aria-label="Subject"
            maxLength={live ? 200 : 240}
            placeholder="Add a subject"
            value={d.subject}
            readOnly={d.held}
            onChange={(e) => edit({ subject: e.target.value })}
          />
        </label>
      </div>
      {d.held && (
        <p role="alert" className="ox-live-error">
          Delivery is unconfirmed.{' '}
          {connected
            ? 'Sync to check Sent before sending another copy.'
            : 'Reconnect the original account to check Sent.'}
        </p>
      )}
      {!d.held && recommended && recommended !== d.sender && !p.sender && (
        <button
          type="button"
          className="ox-sender-tip"
          onClick={() => patch(p.id, { sender: recommended, draft: { ...d, sender: recommended } })}
        >
          <Glyph name="school" size={16} /> Use {address(recommended)} for {p.org}
          <Glyph name="arrowRight" size={15} />
        </button>
      )}
      {previous && (
        <Disclosure
          className="ox-quoted"
          title="Previous email"
          detail={previous.subject}
          icon="reply"
        >
          <p>{previous.body}</p>
        </Disclosure>
      )}
      <textarea
        className="ox-body"
        maxLength={live ? 20000 : undefined}
        value={d.body}
        readOnly={d.held}
        aria-label="Email body"
        placeholder="Write your email"
        onChange={(e) => edit({ body: e.target.value })}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && valid) {
            e.preventDefault()
            review()
          }
        }}
      />
      {d.attachment && (
        <div className="ox-attachment">
          <Glyph name="file" />
          <span title={d.attachment}>{d.attachment}</span>
          {!d.held && (
            <Control
              label="Remove attachment"
              icon="close"
              size={16}
              onClick={() => edit({ attachment: undefined, attachmentFile: undefined })}
            />
          )}
        </div>
      )}
      {!valid && !d.held && (
        <div className="ox-mail-warning" role="status">
          {!p.messages.length && !canApproveContact(p) ? (
            'Check this contact’s name, role and email against the original source before review.'
          ) : d.attachment && !d.attachmentFile ? (
            'Remove and reattach this file before review.'
          ) : !connected ? (
            <button className="ox-link" onClick={() => go('Settings')}>
              Connect a sending account
            </button>
          ) : (
            'Enter a subject and message to review this email.'
          )}
        </div>
      )}
      <div className="ox-compose-bar">
        {!d.attachment && !d.held && (
          <button className="ox-link" onClick={() => openPicker(true)}>
            <Glyph name="attachment" size={17} />
            Attach file
          </button>
        )}
        {live && !reply && !d.held && canApproveContact(p) && (
          <DraftModel live={live} p={p} key={p.id} />
        )}
        <div className="push" />
        {hasNext && (
          <Action kind="tertiary" onClick={next}>
            Skip
          </Action>
        )}
        {d.held ? (
          connected ? (
            <Action kind="primary" icon="sync" disabled={syncing} onClick={() => void syncMail()}>
              {syncing ? 'Checking…' : 'Sync mail'}
            </Action>
          ) : (
            <Action kind="primary" onClick={() => go('Settings')}>
              Reconnect account
            </Action>
          )
        ) : (
          <Action kind="primary" tail="arrowRight" disabled={!valid} onClick={review}>
            Review email
          </Action>
        )}
      </div>
      {attaching && (
        <AttachmentPicker current={p} selected={selected} close={() => openPicker(false)} />
      )}
      {discard && (
        <Modal title="Discard this draft?" onClose={() => setDiscard(false)}>
          <p>
            {p.name} will stay in {space.name}. You can prepare another draft later.
          </p>
          <div className="ox-modal-foot">
            <Cancel>Keep draft</Cancel>
            <Action
              kind="danger"
              onClick={() => {
                patch(p.id, { draft: undefined })
                setDiscard(false)
                notify({
                  text: 'Draft discarded',
                  action: 'Undo',
                  run: () => patch(p.id, { draft: d })
                })
              }}
            >
              Discard draft
            </Action>
          </div>
        </Modal>
      )}
    </div>
  )
}

// Avoid flashing a notice for reviews that finish immediately.
function CheckingReview({ single }: { single: boolean }): React.JSX.Element {
  const [show, setShow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setShow(true), 300)
    return () => clearTimeout(timer)
  }, [])
  return (
    <span role="status" className="ox-review-check">
      {show && (
        <>
          <Glyph name="clock" size={15} />
          {single ? 'Checking email…' : 'Checking selection…'}
        </>
      )}
    </span>
  )
}

export function DraftReview({
  items: opened,
  onClose,
  onSend,
  single,
  hasNext,
  initialId,
  onEdit,
  onSelection
}: {
  items: Contact[]
  onClose: () => void
  onSend: (ids: string[], at: number) => void
  single: boolean
  hasNext: boolean
  initialId: string
  onEdit: (p: Contact) => void
  onSelection: (ids: string[]) => void
}): React.JSX.Element {
  const { data, live, space, notify, go } = useWorkspace()
  const [items, setItems] = useState(opened)
  const currentItems = useMemo(() => reviewContacts(items, space.people), [items, space.people])
  if (currentItems && items !== currentItems) setItems(currentItems)
  const [approval, setApproval] = useState<{
    selection: Contact[]
    tokens: string[]
    error?: string
  }>()
  const [sending, setSending] = useState(0)
  const busy = useRef(false)
  const [active, setActive] = useState(() =>
    Math.max(
      0,
      items.findIndex((p) => p.id === initialId)
    )
  )
  const [excluded, exclude] = useState<string[]>([])
  function setExcluded(ids: string[]): void {
    if (busy.current) return
    exclude(ids)
    onSelection(items.filter((p) => !ids.includes(p.id)).map((p) => p.id))
  }
  // A new selection, even of the same size, cannot use the previous approval.
  const selected = useMemo(() => items.filter((p) => !excluded.includes(p.id)), [items, excluded])
  const prepared = approval?.selection === selected && currentItems ? approval : undefined
  const tokens = prepared?.tokens ?? []
  const problem = prepared?.error
  const p = items[active],
    d = p.draft!
  // Never retarget a reply to a message that arrived while the user was reviewing.
  const changedThreads = new Set(
    items.filter((c, i) => lastMessage(c)?.recordId !== lastMessage(opened[i])?.recordId)
  )
  const changedThread = selected.find((c) => changedThreads.has(c))
  const newReply = changedThread && lastMessage(changedThread)?.incoming ? changedThread : undefined
  const invalid = changedThread ?? selected.find((c) => !draftReady(c, data.prefs))
  const checking = !!live && !sending && !!selected.length && !invalid && !prepared
  const accounts = [...new Set(selected.map((c) => c.draft!.sender))]
  const attachments = selected.filter((c) => !!c.draft?.attachment).length
  const prepare = useEffectEvent(async (current: () => boolean): Promise<string[]> => {
    const api = desktopApi()
    if (!live || !api || !selected.length || invalid) return []
    await live.flush()
    if (!current()) return []
    const entries = await Promise.all(selected.map((c) => envelope(space, c, api)))
    return prepareReview(api, entries, current)
  })
  useEffect(() => {
    if (!desktopApi() || !currentItems || !selected.length || invalid || busy.current) return
    let valid = true
    void prepare(() => valid)
      .then((result) => {
        if (valid) setApproval({ selection: selected, tokens: result })
      })
      .catch((e) => {
        if (valid) setApproval({ selection: selected, tokens: [], error: errorText(e) })
      })
    return () => {
      valid = false
    }
  }, [currentItems, selected, invalid])
  async function confirm(at: number): Promise<void> {
    if (busy.current || !currentItems || invalid || !selected.length) return
    const api = desktopApi()
    if (!live || !api) {
      setApproval({
        selection: selected,
        tokens: [],
        error: 'Reconnect to the desktop app before sending.'
      })
      return
    }
    if (tokens.length !== selected.length) return
    busy.current = true
    notify()
    const done: string[] = []
    let error = ''
    try {
      for (let i = 0; i < selected.length; i++) {
        setSending(i + 1)
        const status = await api.deliver(tokens[i])
        if (status !== 'sent') {
          error =
            status === 'unknown'
              ? 'Delivery unconfirmed. Sync mail and check Sent.'
              : 'Delivery failed. Check your sending account.'
          break
        }
        done.push(selected[i].id)
      }
    } catch (e) {
      error = errorText(e)
    }
    try {
      await live.refresh()
    } catch {
      error = 'Sync mail to check delivery before retrying.'
    }
    busy.current = false
    onSend(done, at)
    notify({
      text: [done.length ? count(done.length, 'email') + ' accepted for delivery.' : '', error]
        .filter(Boolean)
        .join(' ')
    })
  }
  if (!currentItems && !sending)
    return (
      <Modal title="Review changed" onClose={onClose}>
        <p role="alert">
          A draft or recipient has changed. Reopen the latest drafts before sending.
        </p>
        <div className="ox-modal-foot">
          <Cancel>Back to drafts</Cancel>
        </div>
      </Modal>
    )
  const skipped = excluded.includes(p.id)
  return (
    <Modal
      locked={!!sending}
      title={single ? 'Review email' : 'Review batch'}
      className={'ox-confirm-mail' + (single ? ' single' : '')}
      onClose={onClose}
    >
      {!single && (
        <div className="ox-review-meta">
          <span>
            <Glyph name="mail" size={17} />
            Each person gets a separate email.
          </span>
          {attachments > 0 && (
            <span>
              <Glyph name="attachment" size={17} />
              {count(attachments, 'attachment')}
            </span>
          )}
        </div>
      )}
      <div className="ox-confirm-columns">
        {!single && (
          <div className="ox-confirm-list">
            <div className="ox-inline">
              <strong role="status">
                {selected.length} of {items.length} selected
              </strong>
              <button
                className="ox-link"
                disabled={!!sending}
                onClick={() => setExcluded(excluded.length ? [] : items.map((c) => c.id))}
              >
                {excluded.length ? 'Select all' : 'Clear'}
              </button>
            </div>
            {items.map((c, i) => (
              <div
                key={c.id}
                data-excluded={excluded.includes(c.id)}
                className={'ox-confirm-person' + (c === p ? ' current' : '')}
              >
                <input
                  type="checkbox"
                  aria-label={'Include ' + c.name}
                  disabled={!!sending}
                  checked={!excluded.includes(c.id)}
                  onChange={() =>
                    setExcluded(
                      excluded.includes(c.id)
                        ? excluded.filter((id) => id !== c.id)
                        : [...excluded, c.id]
                    )
                  }
                />
                <button
                  data-initial={!single && c.id === items[active].id ? '' : undefined}
                  aria-current={c === p ? 'true' : undefined}
                  onClick={() => setActive(i)}
                  onKeyDown={(e) => {
                    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
                    const next =
                      e.key === 'Home'
                        ? 0
                        : e.key === 'End'
                          ? items.length - 1
                          : Math.min(
                              items.length - 1,
                              Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1))
                            )
                    e.preventDefault()
                    setActive(next)
                    e.currentTarget
                      .closest('.ox-confirm-list')
                      ?.querySelectorAll<HTMLButtonElement>('.ox-confirm-person button')
                      [next]?.focus()
                  }}
                >
                  <span>
                    <strong>
                      <span className="ox-sr">Preview </span>
                      {c.name}
                    </strong>
                    <small>{c.org}</small>
                  </span>
                  {changedThreads.has(c) && lastMessage(c)?.incoming ? (
                    <Badge tone="blue">New reply</Badge>
                  ) : !draftReady(c, data.prefs) ? (
                    <Badge tone="red">Check</Badge>
                  ) : (
                    c.draft?.attachment && <Glyph name="attachment" size={15} />
                  )}
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="ox-exact" key={p.id}>
          {skipped && (
            <div className="ox-exclude-note" role="status">
              <Glyph name="edit" size={17} />
              Excluded from this send. This email will stay in Drafts.
              <button
                type="button"
                className="ox-link"
                disabled={!!sending}
                onClick={() => setExcluded(excluded.filter((id) => id !== p.id))}
              >
                Include
              </button>
            </div>
          )}
          <div className="ox-inline">
            <strong>{d.subject || 'Missing subject'}</strong>
            <button className="ox-link" disabled={!!sending} onClick={() => onEdit(p)}>
              <Glyph name="edit" size={16} />
              Edit
            </button>
          </div>
          <dl>
            <dt>To</dt>
            <dd>
              {p.name} &lt;{p.email}&gt;
            </dd>
            <dt>From</dt>
            <dd>{address(d.sender)}</dd>
          </dl>
          {d.attachment && (
            <div className="ox-attachment">
              <Glyph name="file" />
              {d.attachment}
            </div>
          )}
          <p>{d.body || 'Empty email'}</p>
        </div>
      </div>
      <div className="ox-confirm-footer">
        <div>
          {newReply ? (
            <div role="status">
              <strong>New reply from {newReply.name}</strong>
              <span>You can reopen this draft from the conversation.</span>
            </div>
          ) : problem ? (
            <span role="alert" className="ox-live-error">
              {problem}
            </span>
          ) : invalid ? (
            <span role="alert">
              <button className="ox-link" onClick={() => onEdit(invalid)}>
                Check the draft for {invalid.name} <Glyph name="right" size={16} />
              </button>
            </span>
          ) : (
            !single && (
              <strong>
                {!selected.length
                  ? 'Select at least one draft.'
                  : accounts
                      .map(
                        (a) =>
                          count(selected.filter((p) => p.draft!.sender === a).length, 'email') +
                          ' from ' +
                          address(a)
                      )
                      .join(' · ')}
              </strong>
            )
          )}
          {checking && <CheckingReview single={single} />}
        </div>
        {!sending && <Cancel>Back</Cancel>}
        {newReply && !sending ? (
          <Action
            kind="primary"
            icon="inbox"
            onClick={() => go({ page: 'Inbox', person: newReply.id })}
          >
            Read reply
          </Action>
        ) : (
          <Action
            kind="primary"
            icon="send"
            aria-busy={checking}
            disabled={
              !selected.length ||
              !!invalid ||
              !!sending ||
              !!problem ||
              !live ||
              tokens.length !== selected.length
            }
            onClick={(event) => void confirm(Math.round(performance.timeOrigin + event.timeStamp))}
          >
            {sending
              ? 'Sending ' + sending + ' of ' + selected.length + '…'
              : single
                ? hasNext
                  ? 'Send and next'
                  : 'Send email'
                : 'Send ' + count(selected.length, 'email')}
          </Action>
        )}
      </div>
    </Modal>
  )
}
