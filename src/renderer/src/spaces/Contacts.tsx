import { broaderResearch } from './publicResearch'
import { AIConnection } from './LiveConnections'
import { Openings, VerifyContact } from './Sources'
import { ResearchReferences } from '../components/ResearchReferences'
import { Choice } from './Controls'
import { TokenField } from './TokenField'
import { keyOf, tagSuggestions, uniqueTerms } from './tokens'
import { useState } from 'react'
import { Action, Badge, ContactName, Empty, Modal, Popup, SearchInput, StageBadge } from './UI'
import { Glyph } from './Glyph'
import { ContactDetails } from './ContactDetails'
import {
  canApproveContact,
  contactMatches,
  count,
  decisionList,
  filterLabels,
  newDraft,
  type Contact,
  type Decision
} from './model'
import { useWorkspace } from './useWorkspace'
import './contacts.css'

type Group = 'All' | Decision
function groupOf(p: Contact): Group {
  return p.draft || p.messages.length ? 'All' : p.decision
}
function State({ p }: { p: Contact }): React.JSX.Element {
  if (p.draft) return <Badge tone="purple">Draft</Badge>
  if (p.stage) return <StageBadge stage={p.stage} />
  if (p.draftIssue && p.decision === 'Ready') return <Badge tone="amber">No draft</Badge>
  return (
    <Badge
      tone={p.decision === 'Ready' ? 'green' : p.decision === 'Needs review' ? 'amber' : 'gray'}
    >
      {p.decision}
    </Badge>
  )
}

function BatchTags({ selected }: { selected: Contact[] }): React.JSX.Element {
  const { space, change, notify } = useWorkspace()
  const [tags, setTags] = useState<string[]>([])
  const [query, type] = useState('')
  const [version, reset] = useState(0)
  const names = tagSuggestions(space.people)
  function apply(values: string[], close: () => void): void {
    if (!values.length) return
    const added = new Map(
      selected.map((p) => [p.id, values.filter((v) => !p.tags.some((t) => keyOf(t) === keyOf(v)))])
    )
    change((s) => ({
      ...s,
      people: s.people.map((p) =>
        added.has(p.id) ? { ...p, tags: uniqueTerms([...p.tags, ...added.get(p.id)!]) } : p
      )
    }))
    const changed = [...added.values()].filter((t) => t.length).length
    close()
    if (!changed) {
      notify({ text: 'Everyone selected already has these tags' })
      return
    }
    notify({
      text: 'Tagged ' + count(changed, 'contact'),
      action: 'Undo',
      run: () => {
        change((s) => ({
          ...s,
          people: s.people.map((p) =>
            added.has(p.id)
              ? { ...p, tags: p.tags.filter((tag) => !added.get(p.id)!.includes(tag)) }
              : p
          )
        }))
      }
    })
  }
  return (
    <Popup
      label="Tag selected contacts"
      buttonClass="ox-batch-tag"
      className="ox-batch-tag-panel"
      trigger={
        <>
          <Glyph name="tagPlus" size={17} />
          Tag
        </>
      }
      onDismiss={() => {
        setTags([])
        type('')
        reset((v) => v + 1)
      }}
    >
      {(close) => (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            apply(tags, close)
          }}
        >
          <h3>Tag {count(selected.length, 'contact')}</h3>
          <TokenField
            key={version}
            label="Batch tags"
            initial
            style="tags"
            placeholder="Add tags…"
            suggestions={names}
            values={tags}
            perItem={30}
            limit={300}
            onChange={setTags}
            onQuery={type}
            onSubmit={(next) => apply(next, close)}
          />
          <div className="ox-inline">
            <small>Existing tags stay in place.</small>
            <Action
              size="small"
              kind="primary"
              type="submit"
              disabled={!tags.length && !query.trim()}
            >
              Apply
            </Action>
          </div>
        </form>
      )}
    </Popup>
  )
}

export function Contacts(): React.JSX.Element {
  const { live, space, route, go, change, data, notify, stop, running, search } = useWorkspace()
  const batch = space.batches.find((b) => b.id === route.batch)
  const status = batch?.progress
  const isRunning = !!running && batch?.id === running.batchId
  const people = batch ? space.people.filter((p) => p.batchId === batch.id) : space.people
  const [tab, setTab] = useState<Group>(route.decision || 'All')
  const [q, setQ] = useState('')
  const [tag, setTag] = useState('')
  const tags = [...new Set(people.flatMap((p) => p.tags))].sort()
  const [sort, setSort] = useState(batch ? 'Order found' : 'Highest match')
  const [picked, setPicked] = useState<string[]>(route.selection ?? [])
  const openingsOnly = !!live && !people.length && !!status?.openings?.length
  const wider = live && batch && !isRunning && !people.length ? broaderResearch(batch) : undefined
  const [choosingModel, setChoosingModel] = useState(false)
  const [adding, add] = useState(false)
  const [detail, setDetail] = useState(route.person)
  const active = space.people.find((p) => p.id === detail)
  function filterByTag(value: string): void {
    setTag(value)
    setDetail(undefined)
    setTab('All')
    keepVisible((p) => !value || p.tags.includes(value))
  }
  const filtered = people.filter((p) => (!tag || p.tags.includes(tag)) && contactMatches(p, q))
  const visible = filtered
    .filter((p) => tab === 'All' || groupOf(p) === tab)
    .sort((a, b) => {
      if (sort === 'Order found') return 0
      if (sort === 'Name') return a.name.localeCompare(b.name)
      if (sort === 'Organization') return a.org.localeCompare(b.org)
      return b.score - a.score
    })
  const selected = visible.filter((p) => picked.includes(p.id))
  // Keep a visible selection through a filter change. A contact hidden by
  // that change must be explicitly selected again before a bulk action.
  function keepVisible(matches: (p: Contact) => boolean): void {
    setPicked(selected.filter(matches).map((p) => p.id))
  }
  const eligible = selected.filter((p) => !p.messages.length && !p.draft)
  const confirmed = eligible.filter(canApproveContact)
  const ready = confirmed.filter((p) => p.decision === 'Ready')
  const review = confirmed.filter((p) => p.decision !== 'Ready')
  const skippable = eligible.filter((p) => p.decision !== 'Skipped')
  const fullySelected = !!visible.length && selected.length === visible.length
  const current = filtered.filter((p) => groupOf(p) === 'Ready' && canApproveContact(p))
  const hasActiveFilters = !!q || !!tag || tab !== 'All'
  const columns = ['All', ...decisionList] as Group[]
  function decide(next: Decision): void {
    const subset = next === 'Ready' ? review : skippable
    const ids = subset.map((p) => p.id)
    const previous = new Map(subset.map((p) => [p.id, p.decision]))
    change((s) => ({
      ...s,
      people: s.people.map((p) => (ids.includes(p.id) ? { ...p, decision: next } : p))
    }))
    setPicked([])
    if (next === 'Ready') setTab('Ready')
    notify({
      text: count(ids.length, 'contact') + (next === 'Ready' ? ' approved' : ' skipped'),
      action: 'Undo',
      run: () => {
        change((s) => ({
          ...s,
          people: s.people.map((p) =>
            previous.has(p.id) && !p.draft && !p.stage ? { ...p, decision: previous.get(p.id)! } : p
          )
        }))
        setTab(tab)
      }
    })
  }
  function generate(): void {
    if (!ready.length) return
    if (live) {
      void live.compose(ready, space)
      return
    }
    const ids = ready.map((p) => p.id)
    change((s) => ({
      ...s,
      people: s.people.map((p) =>
        ids.includes(p.id) && !p.draft && !p.stage
          ? { ...p, draft: newDraft(p, s, data.profile, data.prefs.sender, data.prefs.chatgpt) }
          : p
      )
    }))
    go({ page: 'Drafts', person: ids[0], batch: batch?.id, selection: ids })
  }
  return (
    <main className="ox-page ox-contacts" aria-label="Contacts">
      <div className="ox-page-title">
        <h1>{batch ? 'Batch results' : 'Contacts'}</h1>
        {!openingsOnly && <span className="ox-count">{people.length}</span>}
        {live && (!batch || openingsOnly) && (
          <Action icon="plus" onClick={() => add(true)}>
            Add contact
          </Action>
        )}
        {live && adding && <VerifyContact close={() => add(false)} />}
        {isRunning ? (
          <Action className="push" icon="pause" onClick={stop}>
            Stop search
          </Action>
        ) : (
          <Action className="push" icon={batch ? 'back' : 'target'} onClick={() => go('Reach')}>
            {batch ? 'Back to Reach' : 'Find contacts'}
          </Action>
        )}
      </div>
      {batch && (
        <div className="ox-batch-info" role="status">
          {isRunning ? (
            <>
              <div className="ox-search-progress" aria-hidden="true">
                <i
                  style={{
                    transform:
                      'scaleX(' +
                      (people.length - (running.initial ?? 0)) / Math.max(1, batch.size) +
                      ')'
                  }}
                />
              </div>
              {running.initial ? (
                <span>Searching for more… · {people.length - running.initial} new</span>
              ) : status ? (
                <span>
                  {status.stage} · {people.length} of {batch.size} found
                </span>
              ) : batch.publicSearch && people.length === 0 ? (
                live && space.goal !== 'Research' ? (
                  'Checking career pages…'
                ) : (
                  'Checking public directories and university pages…'
                )
              ) : (
                'Searching · ' + count(people.length, 'contact') + ' found'
              )}
            </>
          ) : (
            <span>
              {batch.stopped ? 'Stopped · ' : ''}
              {batch.name}
            </span>
          )}
          {!openingsOnly && <span>{batch.mode} approval</span>}
          {!isRunning && !!batch.seen && <span>{count(batch.seen, 'duplicate')} skipped</span>}
          {status &&
            !isRunning &&
            live &&
            space.goal !== 'Research' &&
            (status.checked > 0 || !!status.openings?.length) && (
              <span>
                {status.checked
                  ? count(status.checked, 'listing') + ' checked for contacts'
                  : 'Matching job listings'}
              </span>
            )}
          {status && !status.persistent && <span>Cache unavailable</span>}
          {people.length > 0 && filterLabels(batch.filters).length > 0 && (
            <button className="ox-link" onClick={() => go({ page: 'Reach', batch: batch.id })}>
              Adjust filters
            </button>
          )}
        </div>
      )}
      {batch?.criteria && (!isRunning || !!running.initial) && (
        <div className="ox-reach-summary">
          {people.length > 0 && (
            <span>
              {isRunning
                ? 'Keeping existing results'
                : batch.stopped
                  ? 'Search stopped'
                  : batch.error
                    ? 'Search incomplete'
                    : status?.stage === 'budget'
                      ? 'More pages available'
                      : status?.more
                        ? 'More sources available'
                        : 'Checked available sources'}
            </span>
          )}
          {status?.unavailable?.length ? <span>{status.unavailable.join(' · ')}</span> : null}
          {(!status?.exhausted || batch.error || batch.stopped) && (
            <button
              type="button"
              className="ox-link"
              disabled={!!running}
              onClick={() =>
                search(batch.filters, batch.size, batch.mode, {
                  appendTo: batch.id,
                  criteria: people.length || status?.openings?.length ? batch.criteria : undefined,
                  deeper:
                    status?.deeper || (!batch.error && !batch.stopped && status?.stage !== 'target')
                })
              }
            >
              {batch.error
                ? 'Retry unfinished sources'
                : batch.stopped
                  ? 'Resume search'
                  : status?.stage === 'target' && status.more
                    ? 'Find next ' + batch.size
                    : status?.deeper
                      ? 'Continue search'
                      : 'Search deeper'}
            </button>
          )}
          <button
            className="ox-link"
            disabled={!!running}
            type="button"
            onClick={() =>
              search(batch.filters, batch.size, batch.mode, {
                appendTo: batch.id,
                criteria: people.length || status?.openings?.length ? batch.criteria : undefined,
                refresh: true
              })
            }
          >
            Refresh sources
          </button>
        </div>
      )}
      <ResearchReferences papers={status?.papers} />
      {live && !!status?.openings?.length && (
        <Openings key={batch?.id} jobs={status.openings} expanded={!people.length} />
      )}
      {openingsOnly ? (
        <div className="ox-listing-foot">
          <p>These listings don’t include a verified contact. Open a posting to apply directly.</p>
          <Action size="small" onClick={() => go({ page: 'Reach', batch: batch?.id })}>
            Change filters
          </Action>
        </div>
      ) : people.length === 0 && !isRunning ? (
        <Empty
          title={
            batch?.stopped
              ? 'Search stopped'
              : batch?.error
                ? 'Search incomplete'
                : wider
                  ? 'No matching contacts'
                  : batch?.publicSearch
                    ? 'No new published addresses'
                    : batch
                      ? 'No new matches'
                      : 'No contacts yet'
          }
          detail={
            batch?.error ||
            wider?.detail ||
            (batch?.stopped
              ? 'No contacts were added.'
              : batch
                ? batch.seen
                  ? batch.filters.newOnly
                    ? 'These contacts are already in your Spaces. To include people from other Spaces, change your filters.'
                    : 'These contacts are already in this Space. View them or broaden your search.'
                  : live && space.goal !== 'Research'
                    ? 'Try a different role, employer or location.'
                    : batch.publicSearch
                      ? 'Try a different topic or institution. Only university pages with a clear name and address can be added.'
                      : 'Try a broader location or remove a keyword.'
                : 'Run your saved search to build a list.')
          }
          icon="contacts"
        >
          {wider && batch && (
            <Action
              kind="primary"
              disabled={!!running}
              onClick={() =>
                search(wider.filters, batch.size, batch.mode, { criteria: wider.criteria })
              }
            >
              {wider.label}
            </Action>
          )}
          {batch?.seen ? (
            <Action kind="primary" onClick={() => go('Contacts')}>
              All contacts
            </Action>
          ) : null}
          <Action onClick={() => go({ page: 'Reach', batch: batch?.id })}>
            {batch?.stopped ? 'Back to search' : batch ? 'Change filters' : 'Open Reach'}
          </Action>
        </Empty>
      ) : (
        <>
          <div className="ox-results-tools">
            <div className="ox-tabs" role="group" aria-label="Contact status">
              {columns.map((k) => (
                <button
                  key={k}
                  aria-pressed={tab === k}
                  onClick={() => {
                    setTab(k)
                    keepVisible((p) => k === 'All' || groupOf(p) === k)
                  }}
                >
                  {k}{' '}
                  <span>
                    {k === 'All'
                      ? filtered.length
                      : filtered.filter((p) => groupOf(p) === k).length}
                  </span>
                </button>
              ))}
            </div>
            <SearchInput
              label="Filter contacts"
              placeholder="Search contacts"
              value={q}
              onChange={(v) => {
                setQ(v)
                keepVisible((p) => contactMatches(p, v))
              }}
            />
            {(!!tags.length || tag) && (
              <Popup
                label="Filter contacts by tag"
                title="Filter contacts by tag"
                trigger={<Glyph name="tag" size={18} />}
                buttonClass={'ox-control ox-tag-trigger' + (tag ? ' active' : '')}
                className="ox-filter-tags"
                align="right"
              >
                {(close) => (
                  <>
                    <div className="ox-caption">Tags</div>
                    {['', ...tags].map((t) => (
                      <button
                        key={t}
                        className="ox-menu-item"
                        aria-pressed={tag === t}
                        onClick={() => {
                          filterByTag(t)
                          close()
                        }}
                      >
                        {t || 'All tags'}
                        {tag === t && <Glyph name="check" size={16} />}
                      </button>
                    ))}
                  </>
                )}
              </Popup>
            )}
            <Choice
              label="Sort contacts"
              value={sort}
              onChange={setSort}
              icon="sort"
              align="right"
              options={[...(batch ? ['Order found'] : []), 'Highest match', 'Name', 'Organization']}
            />
          </div>
          {tag && (
            <div className="ox-applied ox-contact-tag">
              <button aria-label={'Clear tag ' + tag} onClick={() => filterByTag('')}>
                <Glyph name="tag" size={14} />
                {tag}
                <Glyph name="close" size={14} />
              </button>
            </div>
          )}
          <div className={'ox-selection' + (selected.length ? ' is-selected' : '')}>
            <label>
              <input
                type="checkbox"
                aria-label="Select visible contacts"
                ref={(el) => {
                  if (el) el.indeterminate = !fullySelected && !!selected.length
                }}
                checked={fullySelected}
                disabled={!visible.length}
                onChange={() => setPicked(fullySelected ? [] : visible.map((p) => p.id))}
              />
              {selected.length ? selected.length + ' selected' : 'Select all'}
            </label>
            {selected.length ? (
              <div className="ox-inline">
                <BatchTags selected={selected} />
                {skippable.length > 0 && (
                  <Action size="small" onClick={() => decide('Skipped')}>
                    Skip
                  </Action>
                )}
                {review.length > 0 && (
                  <Action
                    size="small"
                    icon="check"
                    kind={ready.length ? 'secondary' : 'primary'}
                    onClick={() => decide('Ready')}
                  >
                    Approve {review.length}
                  </Action>
                )}
                {live && ready.length > 0 && (
                  <AIConnection live={live} quick onBusy={setChoosingModel} />
                )}
                {ready.length > 0 && (
                  <Action
                    size="small"
                    kind="primary"
                    icon="edit"
                    disabled={!!(choosingModel || live?.localPending || live?.drafting)}
                    onClick={generate}
                  >
                    Prepare {count(ready.length, 'draft')}
                  </Action>
                )}
              </div>
            ) : (tab === 'All' || tab === 'Ready') && current.length > 0 ? (
              <button className="ox-link" onClick={() => setPicked(current.map((p) => p.id))}>
                Select {current.length} ready
              </button>
            ) : null}
          </div>
          <div className="ox-contact-row ox-column-head">
            <span />
            <span>Contact</span>
            <span>Focus</span>
            <span>Location</span>
            <span>Match</span>
            <span>Status</span>
            <span />
          </div>
          {visible.map((p) => (
            <div className="ox-contact-row" data-picked={picked.includes(p.id)} key={p.id}>
              <input
                type="checkbox"
                aria-label={'Select ' + p.name}
                checked={picked.includes(p.id)}
                onChange={() =>
                  setPicked((xs) =>
                    xs.includes(p.id) ? xs.filter((id) => id !== p.id) : [...xs, p.id]
                  )
                }
              />
              <button onClick={() => setDetail(p.id)}>
                <span className="ox-sr">View </span>
                <ContactName person={p} />
                <span className="ox-contact-area">
                  {p.area}
                  {p.previous ? (
                    <small>Contacted in {p.previous}</small>
                  ) : (
                    p.decision === 'Needs review' && (
                      <small>
                        {p.evidence && !p.evidence.emailConfirmed
                          ? 'Check email'
                          : p.evidence && !p.evidence.roleConfirmed
                            ? 'Check role'
                            : !canApproveContact(p)
                              ? 'Recheck after edit'
                              : 'Check availability'}
                      </small>
                    )
                  )}
                </span>
                <span className="ox-contact-region">{p.region}</span>
                <span className="ox-score">
                  {p.score}
                  <span>
                    <i style={{ transform: 'scaleX(' + p.score / 100 + ')' }} />
                  </span>
                </span>
                <State p={p} />
                <Glyph name="panel" size={16} />
              </button>
            </div>
          ))}
          {!visible.length && !isRunning && (
            <Empty title={q ? 'No matching contacts' : 'No contacts in this group'}>
              {hasActiveFilters && (
                <button
                  className="ox-link"
                  onClick={() => {
                    setQ('')
                    filterByTag('')
                  }}
                >
                  Show all contacts
                </button>
              )}
            </Empty>
          )}
        </>
      )}
      {active && (
        <Modal
          title="Contact details"
          className="ox-contact-modal"
          onClose={() => setDetail(undefined)}
        >
          <ContactDetails person={active} actions onFilter={filterByTag} />
        </Modal>
      )}
    </main>
  )
}
