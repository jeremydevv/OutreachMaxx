import { SpaceDrawer } from './SpaceForm'
import { SpaceGlyph } from './SpaceIcon'
import { useState } from 'react'
import { Glyph } from './Glyph'
import { Action, Avatar, Control, ReplyStatus } from './UI'
import { count, dateLabel, lastIncoming } from './model'
import { useWorkspace } from './useWorkspace'

export function Home(): React.JSX.Element {
  const { data, go } = useWorkspace()
  const [editing, edit] = useState<string>()
  const selected = data.spaces.find((s) => s.id === editing)
  const [all, setAll] = useState(false)
  const replies = data.spaces
    .flatMap((s) =>
      s.people
        .filter((p) => p.stage !== 'Archived' && lastIncoming(p))
        .map((p) => ({ s, p, m: lastIncoming(p)! }))
    )
    .sort((a, b) => b.m.at - a.m.at)
  const unread = replies.filter(({ p }) => p.unread)
  const items = all ? replies : unread.slice(0, 4)
  const unfinished = data.spaces.find((s) => s.people.some((p) => p.draft))
  const drafts = unfinished?.people.filter((p) => p.draft).length ?? 0
  return (
    <main className="ox-page ox-home" aria-label="Home">
      <div className="ox-page-title">
        <h1>{all ? 'Recent replies' : 'New replies'}</h1>
        <span className="ox-count">{all ? replies.length : unread.length}</span>
        {replies.length > 0 && (
          <button className="ox-link push" onClick={() => setAll(!all)}>
            {all ? 'Unread only' : 'View all replies'}{' '}
            <Glyph name={all ? 'left' : 'right'} size={16} />
          </button>
        )}
      </div>
      <div className="ox-replies">
        {items.map(({ s, p, m }) => (
          <button
            className="ox-reply-row"
            key={s.id + p.id}
            onClick={() => go({ page: 'Inbox', space: s.id, person: p.id })}
          >
            <span className={'ox-unread ' + (p.unread ? 'active' : '')} />
            <Avatar name={p.name} photo={p.photo} />
            <span className="ox-byline">
              <strong>{p.name}</strong>
              <small>{s.name}</small>
            </span>
            <span className="ox-message-snippet">
              <strong>{p.pendingDecision ? 'Decision made' : m.subject}</strong>
              <small>{p.pendingDecision ? p.org : m.body.split('\n\n')[1] || m.body}</small>
            </span>
            <span className="ox-reply-status">
              <ReplyStatus person={p} />
            </span>
            <time>{dateLabel(m.at, true)}</time>
            <Glyph name="right" size={16} />
          </button>
        ))}
        {!items.length && (
          <div className="ox-caught-up">
            <Glyph name="checkCircle" size={24} />
            <div>
              <h2>{replies.length ? 'You’re caught up' : 'No replies yet'}</h2>
              <p>
                {unfinished
                  ? count(drafts, 'draft') +
                    (drafts === 1 ? ' is' : ' are') +
                    ' ready for review in ' +
                    unfinished.name +
                    '.'
                  : 'Replies to your outreach will appear here.'}
              </p>
            </div>
            {unfinished && (
              <Action
                className="push"
                tail="arrowRight"
                onClick={() => go({ page: 'Drafts', space: unfinished.id })}
              >
                Review drafts
              </Action>
            )}
          </div>
        )}
      </div>
      <div className="ox-page-title ox-subtitle">
        <h2>Your spaces</h2>
        <Action icon="plus" kind="primary" className="push" onClick={() => go('New Space')}>
          New Space
        </Action>
      </div>
      <div className="ox-space-list">
        <div className="ox-space-row ox-column-head">
          <span>Space</span>
          <span>Drafts</span>
          <span>Sent</span>
          <span>Replies</span>
          <span>Accepted</span>
          <span />
        </div>
        {data.spaces.map((s) => {
          const drafted = s.people.filter((p) => p.draft).length,
            sent = s.people.filter((p) => p.messages.length).length,
            received = s.people.filter(lastIncoming).length,
            accepted = s.people.filter((p) => p.stage === 'Accepted').length
          return (
            <div key={s.id} className="ox-space-item">
              <button className="ox-space-row" onClick={() => go({ page: 'Reach', space: s.id })}>
                <span className="ox-identity">
                  <SpaceGlyph space={s} />
                  <span>
                    <strong>{s.name}</strong>
                    <small>{s.topics}</small>
                  </span>
                </span>
                <span>{drafted}</span>
                <span>{sent}</span>
                <span>{received}</span>
                <span className={accepted ? 'is-success' : ''}>{accepted}</span>
              </button>
              <Control
                size={20}
                icon="dots"
                label={'Edit Space · ' + s.name}
                onClick={() => edit(s.id)}
              />
            </div>
          )
        })}
      </div>
      {selected && <SpaceDrawer space={selected} close={() => edit(undefined)} />}
    </main>
  )
}
