import { GiftIcon } from '@phosphor-icons/react'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { Action, Avatar, Control, Empty, Modal, Popup, SearchInput, ReplyStatus } from './UI'
import { Glyph } from './Glyph'
import { ContactDetails } from './ContactDetails'
import { DraftEditor, DraftReview } from './DraftReview'
import { useWorkspace } from './useWorkspace'
import {
  address,
  revealDecision,
  dateLabel,
  lastIncoming,
  lastMessage,
  lastOutgoing,
  localDateKey,
  reminderLabel,
  matchText,
  needsReply,
  newDraft,
  restoreStage,
  stageChange,
  type Contact
} from './model'
import { errorText } from './connected'
import './mail.css'

function FollowUp({ p }: { p: Contact }): React.JSX.Element {
  const { patch, notify } = useWorkspace()
  const current = p.followUp ? reminderLabel(p.followUp) : undefined
  const choices = [1, 3, 7, 14].map((days) => {
    const date = new Date()
    date.setDate(date.getDate() + days)
    return {
      days,
      iso: localDateKey(date),
      date: date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
    }
  })
  function schedule(iso?: string): void {
    patch(p.id, { followUp: iso })
    notify({
      text: iso
        ? 'Follow-up set for ' + (iso === choices[0].iso ? 'tomorrow' : reminderLabel(iso))
        : 'Reminder removed',
      action: 'Undo',
      run: () => patch(p.id, { followUp: p.followUp })
    })
  }
  return (
    <Popup
      label={current ? 'Follow up · ' + current : 'Set follow-up'}
      title="Set follow-up"
      trigger={
        <>
          <Glyph name="clock" size={17} />
          {current ? 'Follow up · ' + current : 'Follow up'}
        </>
      }
      className="ox-schedule"
      buttonClass="ox-follow"
    >
      {(close) => (
        <>
          <div className="ox-caption">Remind me</div>
          {choices.map(({ days, iso, date }) => (
            <button
              className="ox-menu-item"
              key={days}
              aria-pressed={iso === p.followUp}
              onClick={() => {
                schedule(iso)
                close()
              }}
            >
              {days === 1 ? 'Tomorrow' : 'In ' + days + ' days'}
              <small className="push">{date}</small>
            </button>
          ))}
          {p.followUp && (
            <button
              className="ox-menu-item"
              onClick={() => {
                schedule()
                close()
              }}
            >
              Remove reminder
            </button>
          )}
        </>
      )}
    </Popup>
  )
}

function Conversation({ p }: { p: Contact }): React.JSX.Element {
  const { data, patch, notify, space, go, route } = useWorkspace()
  const thread = useRef<HTMLDivElement>(null)
  const [justOpened, setOpened] = useState(false)
  const [opening, setOpening] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  function reveal(instant: boolean): void {
    if (opening) return
    function finish(): void {
      setOpened(true)
      setOpening(false)
      patch(p.id, {
        stage: revealDecision(p).stage,
        pendingDecision: undefined,
        unread: data.prefs.markRead === false ? p.unread : false
      })
      requestAnimationFrame(() => thread.current?.focus({ preventScroll: true }))
    }
    if (instant || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      finish()
      return
    }
    setOpening(true)
    timer.current = setTimeout(finish, 320)
  }
  useLayoutEffect(() => {
    const parent = thread.current
    const message = parent?.lastElementChild
    if (!parent || !message) return
    let follow = true
    function reveal(): void {
      if (!follow || !parent || !message) return
      const start =
        message.getBoundingClientRect().top - parent.getBoundingClientRect().top + parent.scrollTop
      parent.scrollTop = Math.min(start, parent.scrollHeight - parent.clientHeight)
    }
    function onScroll(): void {
      if (!parent) return
      follow = parent.scrollHeight - parent.scrollTop - parent.clientHeight < 3
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(parent)
    observer.observe(message)
    parent.addEventListener('scroll', onScroll)
    return () => {
      observer.disconnect()
      parent.removeEventListener('scroll', onScroll)
    }
  }, [p.messages.length, p.pendingDecision])
  const last = lastMessage(p)!
  if (p.pendingDecision)
    return (
      <article className="ox-sealed" data-reveal={opening}>
        <div className="ox-gift">
          <GiftIcon size={64} weight="duotone" />
        </div>
        <small>{p.org}</small>
        <h2>Decision made</h2>
        <p>{p.name} sent a decision about your outreach.</p>
        <Action kind="primary" disabled={opening} onClick={(e) => reveal(!e.detail)}>
          {opening ? 'Opening…' : 'Reveal decision'}
        </Action>
      </article>
    )
  const archived = p.stage === 'Archived'
  function reply(): void {
    if (!p.draft)
      patch(p.id, {
        draft: { ...newDraft(p, space, data.profile, last.sender), deliveryId: crypto.randomUUID() }
      })
    go({ page: 'Drafts', person: p.id })
  }
  function archive(): void {
    const target = archived ? restoreStage(p) : 'Archived'
    patch(p.id, stageChange(p, target))
    notify({
      text: archived ? 'Restored to ' + target : 'Conversation archived',
      action: 'Undo',
      run: () =>
        patch(p.id, {
          stage: p.stage,
          priorStage: p.priorStage,
          manual: p.manual,
          keepActive: p.keepActive,
          unread: p.unread
        })
    })
  }
  return (
    <article className="ox-conversation">
      <div className="ox-pane-title">
        <h2 title={last.subject}>{last.subject}</h2>
        {route.page === 'Inbox' && (
          <Control
            className="push"
            icon={p.unread ? 'check' : 'mail'}
            label={p.unread ? 'Mark as read' : 'Mark as unread'}
            onClick={() => patch(p.id, { unread: !p.unread })}
          />
        )}
        <Control
          label={archived ? 'Restore conversation' : 'Archive conversation'}
          icon={archived ? 'undo' : 'archive'}
          onClick={archive}
        />
      </div>
      <div className="ox-thread" ref={thread} tabIndex={-1} data-reveal={justOpened}>
        {justOpened && (
          <div className="ox-decision-banner" role="status">
            {p.stage === 'Accepted' ? 'Offer received' : 'Decision received'} · {p.org}
          </div>
        )}
        {p.messages.map((m, i) => (
          <section className="ox-message" key={i}>
            <div className="ox-message-heading">
              <Avatar
                name={m.incoming ? p.name : data.profile.name}
                photo={m.incoming ? p.photo : undefined}
              />
              <div>
                <strong title={m.incoming ? p.name : data.profile.name}>
                  {m.incoming ? p.name : data.profile.name}
                </strong>
                <small>
                  {m.incoming ? p.email : address(m.sender)} <span>to</span>{' '}
                  {m.incoming ? address(m.sender) : p.email}
                </small>
              </div>
              <time>{dateLabel(m.at, true)}</time>
            </div>
            <p>{m.body}</p>
            {m.attachment && (
              <div className="ox-attachment">
                <Glyph name="file" />
                {m.attachment}
              </div>
            )}
          </section>
        ))}
      </div>
      <div className="ox-compose-bar">
        <FollowUp p={p} />
        {archived ? (
          <Action className="push" icon="undo" onClick={archive}>
            Restore
          </Action>
        ) : (
          <Action className="push" kind="primary" icon={p.draft ? 'edit' : 'reply'} onClick={reply}>
            {p.draft ? 'Open draft' : last.incoming ? 'Reply' : 'Write follow-up'}
          </Action>
        )}
      </div>
    </article>
  )
}

export function Mail(): React.JSX.Element {
  const { data, update, space, route, go, notify, patch, live } = useWorkspace()
  const [syncing, sync] = useState(false)
  async function checkMail(): Promise<void> {
    if (!live || syncing) return
    sync(true)
    try {
      const result = await window.outreachmaxx!.syncMail()
      await live.refresh()
      notify({
        text: result.accounts.some((a) => a.health !== 'Connected')
          ? 'Check account status in Settings.'
          : 'Mail is up to date'
      })
    } catch (e) {
      notify({ text: errorText(e) })
    } finally {
      sync(false)
    }
  }
  const drafts = route.page === 'Drafts',
    inbox = route.page === 'Inbox'
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState(() => {
    if (!drafts && space.people.some((c) => c.id === route.person && c.stage === 'Archived'))
      return 'Archived'
    return route.tag || 'All'
  })
  const [batchOnly, restrictBatch] = useState(drafts && !!route.selection?.length)
  const [selected, setSelected] = useState<string[]>(route.selection || [])
  const [review, setReview] = useState<Contact[]>()
  const [single, setSingle] = useState(false)
  const [detail, setDetail] = useState(false)
  const [narrow, setNarrow] = useState(() => matchMedia('(max-width:1340px)').matches)
  const visibleDrawer = !narrow && data.prefs.contactDrawer !== false
  const reveal = useRef<HTMLButtonElement>(null)
  const hide = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const media = matchMedia('(max-width:1340px)')
    function resize(): void {
      setNarrow(media.matches)
      setDetail(false)
    }
    media.addEventListener('change', resize)
    return () => media.removeEventListener('change', resize)
  }, [])
  function showDrawer(show: boolean): void {
    if (narrow) {
      setDetail(show)
      return
    }
    update((old) => ({ ...old, prefs: { ...old.prefs, contactDrawer: show } }))
    requestAnimationFrame(() => {
      ;(show ? hide : reveal).current?.focus({ preventScroll: true })
    })
  }
  const [focus, setFocus] = useState(route.person)
  const list = useRef<HTMLDivElement>(null)
  const mailboxMessage = inbox ? lastIncoming : lastOutgoing
  const source = space.people.filter((p) =>
    drafts ? p.draft && (!batchOnly || route.selection?.includes(p.id)) : mailboxMessage(p)
  )
  const tags = Array.from(new Set(source.flatMap((p) => p.tags))).sort()
  const visible = source
    .filter((p) => {
      if (!drafts && p.stage === 'Archived' && filter !== 'Archived') return false
      if (filter === 'Needs reply' && !needsReply(p)) return false
      if (filter === 'Waiting' && (p.stage !== 'Email sent' || lastIncoming(p))) return false
      if (filter === 'Follow up' && !p.followUp) return false
      if (filter === 'Archived' && p.stage !== 'Archived') return false
      if (filter.startsWith('tag:') && !p.tags.includes(filter.slice(4))) return false
      return matchText(
        [
          p.name,
          p.org,
          p.email,
          p.department || '',
          p.phone || '',
          p.otherEmail || '',
          p.role,
          p.region,
          ...p.tags,
          ...(drafts
            ? [p.draft!.subject, p.draft!.body]
            : p.messages.flatMap((m) =>
                p.pendingDecision && m.incoming ? ['Decision made'] : [m.subject, m.body]
              ))
        ],
        q
      )
    })
    .sort((a, b) =>
      drafts
        ? Number(!!route.selection?.includes(b.id)) - Number(!!route.selection?.includes(a.id))
        : (mailboxMessage(b)?.at || 0) - (mailboxMessage(a)?.at || 0)
    )
  const p = visible.find((c) => c.id === focus) || visible[0]
  const selectable = visible.filter((c) => !c.draft?.held)
  const checked = selectable.filter((c) => selected.includes(c.id))
  const all = selectable.length > 0 && checked.length === selectable.length
  // A filter may preview another thread while the user types. Only opening it should mark it read.
  const enterMailbox = useEffectEvent(() => {
    if (inbox && data.prefs.markRead !== false && !p?.pendingDecision && p?.unread)
      patch(p.id, { unread: false })
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  })
  useEffect(() => {
    enterMailbox()
  }, [])
  function open(c: Contact): void {
    setFocus(c.id)
    if (inbox && data.prefs.markRead !== false && !c.pendingDecision && c.unread)
      patch(c.id, { unread: false })
  }
  function reviewDrafts(items: Contact[], one = false): void {
    setSingle(one)
    setReview(items)
  }
  function next(ids: string[]): void {
    const current = visible.indexOf(p)
    const dest = [...visible.slice(current + 1), ...visible.slice(0, current)].find(
      (c) => !ids.includes(c.id)
    )
    if (dest) open(dest)
  }
  function send(ids: string[]): void {
    setReview(undefined)
    setSelected((prev) => prev.filter((id) => !ids.includes(id)))
    if (!ids.length) return
    if (p && ids.includes(p.id)) next(ids)
    if (!source.some((c) => !ids.includes(c.id)))
      go({ page: 'Sent', space: space.id, person: ids[0] })
  }
  function selectFilter(name: string): void {
    setFilter(name)
    setFocus(undefined)
  }
  function filterByTag(name: string): void {
    setDetail(false)
    setQ('')
    selectFilter('tag:' + name)
    setFocus(p.id)
    setSelected([])
  }
  function hitKey(e: React.KeyboardEvent<HTMLButtonElement>, i: number): void {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    const j =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? visible.length - 1
          : Math.max(0, Math.min(visible.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))
    open(visible[j])
    list.current?.querySelectorAll<HTMLButtonElement>('button')[j]?.focus()
  }
  return (
    <main
      className="ox-mail"
      data-contact-id={p?.id}
      data-drawer={visibleDrawer && !!p}
      aria-label={route.page}
    >
      <section className="ox-mailbox">
        <div className="ox-pane-title">
          <h1>{route.page}</h1>
          <span className="ox-count">{visible.length}</span>
          {live && !drafts && (
            <button
              className="ox-control"
              disabled={syncing || !data.prefs.accounts.length}
              aria-label="Sync mail"
              title="Sync mail"
              onClick={() => void checkMail()}
            >
              <Glyph name="sync" size={17} />
            </button>
          )}
          {(!drafts || !!tags.length) && (
            <Popup
              label="Filter messages"
              buttonClass={'ox-control push' + (filter !== 'All' ? ' active' : '')}
              trigger={<Glyph name="filter" size={20} />}
              align="right"
              className="ox-mail-filter"
            >
              {(close) => (
                <>
                  <div className="ox-caption">Show</div>
                  {[
                    'All',
                    ...(drafts ? [] : [inbox ? 'Needs reply' : 'Waiting', 'Follow up', 'Archived']),
                    ...tags.map((t) => 'tag:' + t)
                  ].map((label) => (
                    <button
                      key={label}
                      className="ox-menu-item"
                      aria-pressed={filter === label}
                      onClick={() => {
                        selectFilter(label)
                        setSelected([])
                        close()
                      }}
                    >
                      {label.startsWith('tag:') && <Glyph name="tag" size={15} />}
                      {label.replace(/^tag:/, '')}
                      {filter === label && <Glyph name="check" size={16} />}
                    </button>
                  ))}
                </>
              )}
            </Popup>
          )}
        </div>
        <SearchInput
          value={q}
          onChange={(v) => {
            setQ(v)
            setSelected([])
          }}
          onKeyDown={(e) => {
            if ((e.key === 'ArrowDown' || e.key === 'Enter') && visible.length) {
              e.preventDefault()
              open(visible[0])
              list.current?.querySelector('button')?.focus()
            }
          }}
          label={'Search ' + route.page.toLowerCase()}
        />
        {drafts && (
          <div className="ox-mail-bulk">
            <label>
              <input
                type="checkbox"
                aria-label="Select all drafts"
                disabled={!selectable.length}
                checked={all}
                ref={(el) => {
                  if (el) el.indeterminate = !all && !!checked.length
                }}
                onChange={() => setSelected(all ? [] : selectable.map((c) => c.id))}
              />
              {checked.length ? checked.length + ' selected' : 'Select all'}
            </label>
            <button
              className="ox-link"
              disabled={!checked.length}
              onClick={() => reviewDrafts(checked)}
            >
              Review batch
            </button>
          </div>
        )}
        {(batchOnly || filter !== 'All') && (
          <div className="ox-applied">
            {batchOnly && (
              <button title="Show all drafts" onClick={() => restrictBatch(false)}>
                This batch <Glyph name="close" size={14} />
              </button>
            )}
            {filter !== 'All' && (
              <button
                onClick={() => {
                  selectFilter('All')
                  setSelected([])
                }}
              >
                <span>{filter.replace(/^tag:/, '')}</span> <Glyph name="close" size={14} />
              </button>
            )}
          </div>
        )}
        <div className="ox-message-list" ref={list}>
          {visible.map((c, i) => {
            const m = drafts ? c.draft : mailboxMessage(c)
            return (
              <div key={c.id} className={'ox-mail-item' + (p === c ? ' is-open' : '')}>
                {drafts ? (
                  <input
                    type="checkbox"
                    aria-label={'Select draft for ' + c.name}
                    disabled={!!c.draft?.held}
                    checked={!c.draft?.held && selected.includes(c.id)}
                    onChange={() =>
                      setSelected(
                        selected.includes(c.id)
                          ? selected.filter((id) => id !== c.id)
                          : [...selected, c.id]
                      )
                    }
                  />
                ) : (
                  <span className={'ox-unread ' + (c.unread && inbox ? 'active' : '')} />
                )}
                <button
                  aria-current={p === c ? 'true' : undefined}
                  onClick={() => open(c)}
                  onKeyDown={(e) => hitKey(e, i)}
                >
                  <span>
                    <strong>
                      <span className="ox-sr">Open </span>
                      {c.name}
                    </strong>
                    {!drafts && <time>{dateLabel(mailboxMessage(c)!.at, true)}</time>}
                  </span>
                  <small>{c.pendingDecision ? 'Decision made' : m?.subject || 'No subject'}</small>
                  {!drafts && c.stage && (
                    <span className="ox-list-tags">
                      <ReplyStatus person={c} mailbox />
                    </span>
                  )}
                </button>
              </div>
            )
          })}
        </div>
      </section>
      {p ? (
        <>
          <div className="ox-reader" key={p.id}>
            {!visibleDrawer && (
              <Control
                ref={reveal}
                label="Show contact details"
                className="ox-reveal-details"
                aria-expanded={detail}
                icon="panel"
                onClick={() => showDrawer(true)}
              />
            )}
            {drafts ? (
              <DraftEditor
                p={p}
                selected={checked}
                syncMail={checkMail}
                syncing={syncing}
                review={() => reviewDrafts([p], true)}
                next={() => next([p.id])}
                hasNext={visible.length > 1}
              />
            ) : (
              <Conversation p={p} />
            )}
          </div>
          {!narrow && (
            <div className="ox-drawer-clip">
              <aside
                aria-label="Contact details"
                className="ox-mail-details"
                inert={!visibleDrawer}
              >
                <div className="ox-drawer-title">
                  <span>Contact</span>
                  <Control
                    label="Hide contact details"
                    ref={hide}
                    icon="panel"
                    aria-expanded={visibleDrawer}
                    onClick={() => showDrawer(false)}
                  />
                </div>
                <div className="ox-drawer-scroll" key={p.id}>
                  <ContactDetails person={p} onFilter={filterByTag} />
                </div>
              </aside>
            </div>
          )}
          {detail && narrow && (
            <Modal
              className="ox-contact-modal"
              title="Contact details"
              onClose={() => setDetail(false)}
            >
              <ContactDetails person={p} key={p.id} onFilter={filterByTag} />
            </Modal>
          )}
        </>
      ) : (
        <Empty
          icon={drafts ? 'edit' : 'inbox'}
          title={
            source.length
              ? 'No matching emails'
              : drafts
                ? 'No drafts yet'
                : inbox
                  ? 'No replies yet'
                  : 'No sent emails yet'
          }
          detail={
            source.length
              ? 'Clear the search or try another filter.'
              : drafts
                ? 'Choose contacts to prepare your first draft.'
                : 'Your outreach conversations will appear here.'
          }
        >
          {source.length ? (
            <button
              className="ox-link"
              onClick={() => {
                selectFilter('All')
                setSelected([])
                setQ('')
              }}
            >
              Clear search and filters
            </button>
          ) : batchOnly ? (
            <Action onClick={() => restrictBatch(false)}>Show all drafts</Action>
          ) : (
            <Action onClick={() => go(drafts ? 'Contacts' : 'Reach')}>
              {drafts ? 'View contacts' : 'Find contacts'}
            </Action>
          )}
        </Empty>
      )}
      {review && (
        <DraftReview
          items={review}
          onSelection={setSelected}
          single={single}
          hasNext={visible.length > 1}
          initialId={p?.id ?? review[0].id}
          onClose={() => setReview(undefined)}
          onEdit={(c) => {
            setReview(undefined)
            open(c)
          }}
          onSend={send}
        />
      )}
    </main>
  )
}
