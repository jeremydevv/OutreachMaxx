import { Choice } from './Controls'
import { useState, useSyncExternalStore } from 'react'
import { useWorkspace } from './useWorkspace'
import { Avatar, Badge, Empty, SearchInput, StageBadge } from './UI'
import { StatusPicker } from './ContactDetails'
import { Glyph } from './Glyph'
import {
  contactMatches,
  dateLabel,
  lastIncoming,
  lastMessage,
  needsReply,
  reminderLabel,
  stageChange,
  tagTone,
  stages,
  type Contact,
  type Stage
} from './model'
import './status.css'

const compact = window.matchMedia('(max-width: 1450px)')
function watchWidth(update: () => void): () => void {
  compact.addEventListener('change', update)
  return () => compact.removeEventListener('change', update)
}
function ActionHint({ person: p }: { person: Contact }): React.JSX.Element {
  if (p.pendingDecision) return <Badge tone="purple">Decision made</Badge>
  if (p.stage === 'Archived') return <span>Archived</span>
  if (p.draft) return <Badge tone="purple">Draft ready</Badge>
  if (needsReply(p)) return <Badge tone="amber">Needs reply</Badge>
  if (p.followUp) return <Badge tone="blue">Follow up · {reminderLabel(p.followUp)}</Badge>
  if (p.stage === 'Email sent') return <span>Waiting for a reply</span>
  if (p.stage === 'Declined') return <span>No action needed</span>
  return <span>{p.stage}</span>
}
export function Status(): React.JSX.Element {
  const { space, patch, notify, go } = useWorkspace()
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState('All')
  const small = useSyncExternalStore(watchWidth, () => compact.matches)
  const [preference, setView] = useState<'list' | 'board'>()
  const view = preference ?? (small ? 'list' : 'board')
  const [dragged, setDragged] = useState<string>()
  const [over, setOver] = useState<Stage>()
  const conversations = space.people.filter((p) => p.stage)
  const tags = Array.from(new Set(conversations.flatMap((p) => p.tags)))
  const filtered = conversations
    .filter((p) => contactMatches(p, q))
    .filter((p) => {
      if (filter === 'Needs reply') return needsReply(p)
      if (filter === 'Follow-ups') return !!p.followUp && p.stage !== 'Archived'
      if (filter === 'Manual') return !!p.manual
      if (filter.startsWith('tag:')) return p.tags.includes(filter.slice(4))
      return true
    })
    .sort((a, b) => lastMessage(b)!.at - lastMessage(a)!.at)
  function finish(): void {
    setDragged(undefined)
    setOver(undefined)
  }
  function move(stage: Stage): void {
    const p = conversations.find((person) => person.id === dragged)
    finish()
    if (!p || p.stage === stage) return
    patch(p.id, stageChange(p, stage))
    notify({
      text: p.name + ' moved to ' + stage,
      action: 'Undo',
      run: () =>
        patch(p.id, {
          stage: p.stage,
          manual: p.manual,
          keepActive: p.keepActive,
          priorStage: p.priorStage,
          unread: p.unread
        })
    })
  }
  return (
    <main className="ox-status">
      <div className="ox-page-title">
        <h1>Status</h1>
        <span className="ox-count">{filtered.length}</span>
        <div role="group" aria-label="Appearance" className="ox-tabs push">
          <button aria-pressed={view === 'board'} onClick={() => setView('board')}>
            <Glyph name="board" size={16} />
            Board
          </button>
          <button aria-pressed={view === 'list'} onClick={() => setView('list')}>
            <Glyph name="list" size={16} />
            List
          </button>
        </div>
      </div>
      <div className="ox-status-tools">
        <SearchInput value={q} onChange={setQ} label="Search conversations" />
        <Choice
          label="Filter status"
          value={filter}
          onChange={setFilter}
          icon="filter"
          options={[
            { value: 'All', label: 'All conversations' },
            'Needs reply',
            'Follow-ups',
            'Manual',
            ...tags.map((t) => ({
              value: 'tag:' + t,
              label: t,
              group: 'Tags',
              icon: 'tag' as const
            }))
          ]}
        />
        {(q || filter !== 'All') && (
          <button
            className="ox-link"
            onClick={() => {
              setQ('')
              setFilter('All')
            }}
          >
            Clear filters
          </button>
        )}
      </div>
      {filtered.length ? (
        <div className={'ox-status-layout ' + view}>
          {stages.map((stage) => {
            const members = filtered.filter((p) => p.stage === stage)
            if (!members.length && view === 'list') return null
            return (
              <section
                key={stage}
                className="ox-lane"
                aria-label={stage}
                data-over={over === stage}
                data-dragging={!!dragged}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null) && over === stage)
                    setOver(undefined)
                }}
                onDragOver={(e) => {
                  if (dragged) {
                    e.preventDefault()
                    setOver(stage)
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  move(stage)
                }}
              >
                <header>
                  <StageBadge stage={stage} />
                  <span>{members.length}</span>
                </header>
                <div className="ox-stack">
                  {!members.length && <p>{dragged ? 'Drop here' : 'No conversations'}</p>}
                  {members.map((p) => (
                    <div
                      key={p.id}
                      className="ox-status-card"
                      data-drag={dragged === p.id}
                      draggable={view === 'board' && !p.pendingDecision}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', p.id)
                        e.dataTransfer.effectAllowed = 'move'
                        setDragged(p.id)
                      }}
                      onDragEnd={finish}
                    >
                      <button
                        className="ox-open-thread"
                        onClick={() =>
                          go({ page: lastIncoming(p) ? 'Inbox' : 'Sent', person: p.id })
                        }
                      >
                        <span className="ox-sr">Open conversation with </span>
                        <span className="ox-identity">
                          <Avatar name={p.name} photo={p.photo} />
                          <span>
                            <strong>{p.name}</strong>
                            <small>{p.org}</small>
                          </span>
                        </span>
                        <span
                          className="ox-last-subject"
                          title={p.pendingDecision ? 'Decision made' : lastMessage(p)?.subject}
                        >
                          {p.pendingDecision ? 'Decision made' : lastMessage(p)?.subject}
                        </span>
                        {view === 'board' && !!p.tags.length && (
                          <span className="ox-board-tags">
                            {p.tags.slice(0, 2).map((tag) => (
                              <Badge key={tag} tone={tagTone(tag)}>
                                {tag}
                              </Badge>
                            ))}
                            {p.tags.length > 2 && <small>+{p.tags.length - 2}</small>}
                          </span>
                        )}
                        <span className="ox-next">
                          <ActionHint person={p} />
                        </span>
                        <time>{dateLabel(lastMessage(p)!.at)}</time>
                      </button>
                      <StatusPicker person={p} compact />
                    </div>
                  ))}
                </div>
              </section>
            )
          })}
        </div>
      ) : (
        <Empty
          icon="board"
          title={conversations.length ? 'No conversations match' : 'No outreach yet'}
          detail={
            conversations.length
              ? 'Try another name or remove a filter.'
              : 'Sent emails and replies will appear here.'
          }
        >
          <button
            className="ox-link"
            onClick={() => {
              if (!conversations.length) go('Reach')
              else {
                setQ('')
                setFilter('All')
              }
            }}
          >
            {conversations.length ? 'Clear filters' : 'Open Reach'}
          </button>
        </Empty>
      )}
    </main>
  )
}
