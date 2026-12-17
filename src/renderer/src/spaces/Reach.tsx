import { companies } from '../../../preload/boards'
import { CatalogButton } from './CatalogSettings'
import { researchQuery } from './publicResearch'
import { SpaceGlyph } from './SpaceIcon'
import { SpaceDrawer } from './SpaceForm'
import { useLayoutEffect, useRef, useState } from 'react'
import { Glyph, type GlyphName } from './Glyph'
import { Action, Control, Popup } from './UI'
import { Choice, Disclosure } from './Controls'
import { TokenField, type Suggestion } from './TokenField'
import { terms, uniqueTerms } from './tokens'
import {
  count,
  dateLabel,
  filterLabels,
  filterLabel as describe,
  filterKeys,
  roles,
  sources,
  type Facet,
  modes,
  noFilters,
  type Batch,
  type Filters,
  type Mode
} from './model'
import { useDirectory } from './catalog/directory'
import { useWorkspace } from './useWorkspace'
import './reach.css'
const assistIcons: GlyphName[] = ['profile', 'shield', 'bolt']
const explanations = [
  'Review every contact yourself.',
  'Approve strong, verified matches at 85 or above.',
  'Approve verified contacts that meet your criteria.'
]
export function Approval({
  value,
  select
}: {
  value: Mode
  select: (mode: Mode) => void
}): React.JSX.Element {
  return (
    <Popup
      label={'Contact approval: ' + value}
      className="ox-approval-menu"
      buttonClass="ox-mode"
      trigger={
        <>
          <Glyph name={assistIcons[modes.indexOf(value)]} />
          {value}
          <Glyph name="choice" size={16} />
        </>
      }
    >
      {(close) => (
        <>
          <p>How should contacts be approved?</p>
          <div role="group" aria-label="Approval modes">
            {modes.map((mode, j) => (
              <button
                type="button"
                key={mode}
                aria-pressed={value === mode}
                data-initial={value === mode ? '' : undefined}
                onClick={() => {
                  select(mode)
                  close()
                }}
              >
                <Glyph name={assistIcons[j]} size={22} />
                <span>
                  <strong>{mode}</strong>
                  <small>{explanations[j]}</small>
                </span>
                {value === mode && <Glyph name="check" size={20} />}
              </button>
            ))}
          </div>
          <small>Previous outreach is always flagged. You confirm every send.</small>
        </>
      )}
    </Popup>
  )
}
const types: Record<Facet, GlyphName> = {
  region: 'location',
  organization: 'school',
  minScore: 'target',
  roles: 'contacts',
  sources: 'book',
  exclude: 'minus',
  allTerms: 'tag',
  newOnly: 'duplicate',
  perOrg: 'stack'
}
const typicalRegions = [
  'United States',
  'Canada',
  'United Kingdom',
  'Australia',
  'Germany',
  'India',
  'Remote'
]
const schools = [
  'University of Washington',
  'University of Michigan',
  'University of Toronto',
  'University of Oxford',
  'Stanford University',
  'Massachusetts Institute of Technology'
]

function SearchFilters({
  value,
  apply,
  close,
  initial
}: {
  value: Filters
  apply: (f: Filters) => void
  close: () => void
  initial?: Facet
}): React.JSX.Element {
  const [draft, setDraft] = useState(value)
  const { space } = useWorkspace()
  const research = space.goal === 'Research'
  const org = research ? 'Institution' : 'Company'
  const advanced = !!(
    initial && ['exclude', 'allTerms', 'newOnly', 'perOrg', 'sources'].includes(initial)
  )
  function field(
    key: 'region' | 'organization' | 'roles' | 'exclude' | 'sources',
    label: string,
    placeholder: string,
    options: string[]
  ): React.JSX.Element {
    return (
      <div className="ox-field">
        {label}
        <TokenField
          label={label}
          values={terms(draft[key] || '')}
          suggestions={options}
          initial={initial === key || (!initial && key === 'region')}
          placeholder={placeholder}
          limit={450}
          directory={
            key === 'region'
              ? 'location'
              : key === 'roles'
                ? 'role'
                : key === 'exclude'
                  ? 'topic'
                  : key === 'organization' && research
                    ? 'institution'
                    : undefined
          }
          onChange={(items) => setDraft((prev) => ({ ...prev, [key]: items.join(', ') }))}
        />
      </div>
    )
  }
  return (
    <form
      className="ox-filter-form"
      onSubmit={(e) => {
        e.preventDefault()
        apply({ ...draft, keywords: value.keywords })
        close()
      }}
    >
      <div className="ox-inline">
        <h3>Batch filters</h3>
        <Control label="Close filters" icon="close" onClick={close} />
      </div>
      {field('region', 'Location', space.location, typicalRegions)}
      {field(
        'organization',
        org,
        'Any ' + org.toLowerCase(),
        research ? schools : uniqueTerms([...space.people.map((p) => p.org), ...companies])
      )}
      {field('roles', 'Roles', space.role, roles[space.goal])}
      <div className="ox-field">
        Minimum match
        <Choice
          initial={initial === 'minScore'}
          label="Minimum match"
          value={String(draft.minScore)}
          onChange={(v) => setDraft({ ...draft, minScore: Number(v) })}
          options={[0, 75, 80, 85, 90, 95].map((n) => ({
            label: n ? n + ' / 100' : 'Any match',
            value: String(n)
          }))}
        />
      </div>
      <Disclosure
        icon="sliders"
        title="More filters"
        detail="Sources, exclusions and limits"
        initial={advanced}
      >
        {field('sources', 'Sources', space.source, sources[space.goal])}
        {field('exclude', 'Exclude keywords', 'Skip these topics or names', [])}
        <div className="ox-pair">
          <div className="ox-field">
            Keywords
            <Choice
              initial={initial === 'allTerms'}
              label="Keyword matching"
              value={draft.allTerms ? 'All' : 'Any'}
              options={['Any', 'All']}
              onChange={(v) => setDraft({ ...draft, allTerms: v === 'All' })}
            />
          </div>
          <div className="ox-field">
            Per organization
            <Choice
              initial={initial === 'perOrg'}
              align="right"
              label="Per organization"
              value={String(draft.perOrg || 0)}
              options={[0, 1, 2, 3, 5, 10].map((v) => ({
                value: String(v),
                label: v ? String(v) : 'No limit'
              }))}
              onChange={(v) => setDraft({ ...draft, perOrg: Number(v) })}
            />
          </div>
        </div>
        <label className="ox-new-only">
          <input
            type="checkbox"
            data-initial={initial === 'newOnly' ? '' : undefined}
            checked={!!draft.newOnly}
            onChange={(e) => setDraft({ ...draft, newOnly: e.target.checked })}
          />
          Skip contacts in other Spaces
        </label>
      </Disclosure>
      <div className="ox-inline ox-filter-foot">
        <button
          type="button"
          className="ox-link"
          onClick={() => setDraft({ ...noFilters, keywords: value.keywords })}
        >
          Reset
        </button>
        <Action type="submit" kind="primary">
          Apply filters
        </Action>
      </div>
    </form>
  )
}

function BatchSize({
  value,
  select
}: {
  value: string
  select: (value: string) => void
}): React.JSX.Element {
  const [temp, setTemp] = useState(value)
  const valid = Number.isInteger(Number(temp)) && Number(temp) > 0 && Number(temp) <= 100
  return (
    <Popup
      label={'Batch size: ' + count(Number(value), 'contact')}
      className="ox-amount-popup"
      buttonClass="ox-mode ox-amount"
      onDismiss={() => setTemp(value)}
      trigger={
        <>
          <Glyph name="contacts" size={17} />
          {count(Number(value), 'contact')}
          <Glyph name="choice" size={16} />
        </>
      }
    >
      {(close) => (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (valid) {
              select(String(Number(temp)))
              close()
            }
          }}
        >
          <div className="ox-inline">
            <h3>Batch size</h3>
            <Control label="Close batch size" onClick={close} icon="close" />
          </div>
          <div className="ox-presets">
            {[5, 10, 20, 50].map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={n === Number(temp)}
                onClick={() => {
                  select(String(n))
                  close()
                }}
              >
                {n}
              </button>
            ))}
          </div>
          <div className="ox-size">
            <Control
              label="Decrease batch size"
              icon="minus"
              disabled={Number(temp) <= 1}
              onClick={() => setTemp(String(Math.min(100, Number(temp) - 1)))}
            />
            <input
              aria-label="Batch size"
              data-initial=""
              type="number"
              min={1}
              max={100}
              step={1}
              required
              value={temp}
              onChange={(e) => setTemp(e.target.value)}
              onFocus={(e) => e.currentTarget.select()}
              aria-invalid={!valid}
            />
            <Control
              label="Increase batch size"
              icon="plus"
              disabled={Number(temp) >= 100}
              onClick={() => setTemp(String(Math.max(1, Number(temp) + 1)))}
            />
          </div>
          <div className="ox-inline">
            {valid ? <small>Up to 100 contacts</small> : <span role="alert">Enter 1–100.</span>}
            <Action kind="primary" size="small" type="submit" disabled={!valid}>
              Done
            </Action>
          </div>
        </form>
      )}
    </Popup>
  )
}

function QuickFilters({
  options,
  filters,
  setFilters
}: {
  options: string[]
  filters: Filters
  setFilters: (value: Filters) => void
}): React.JSX.Element | null {
  const keywords = terms(filters.keywords)
  const keys = keywords.map((k) => k.toLowerCase())
  const topics = uniqueTerms(options)
    .filter((s) => s.length <= 34)
    .slice(0, 3)
  if (topics.length < 2) return null
  return (
    <div className="ox-quick" role="group" aria-label="Quick filters">
      <span>Focus this batch</span>
      {topics.map((topic) => {
        const active = keys.includes(topic.toLowerCase())
        const next = active
          ? keywords.filter((t) => t.toLowerCase() !== topic.toLowerCase())
          : [...keywords, topic]
        return (
          <button
            type="button"
            aria-pressed={active}
            key={topic}
            disabled={next.join(', ').length > 220}
            onClick={() => setFilters({ ...filters, keywords: next.join(', ') })}
          >
            <Glyph name={active ? 'check' : 'plus'} size={15} />
            {topic}
          </button>
        )
      })}
    </div>
  )
}
function History({ reuse }: { reuse: (b: Batch) => void }): React.JSX.Element | null {
  const { space, go, running } = useWorkspace()
  const [limit, setLimit] = useState(4)
  if (!space.batches.length) return null
  return (
    <section className="ox-history">
      <h2>Previous batches</h2>
      <div className="ox-history-row ox-column-head">
        <span>Date</span>
        <span>Search</span>
        <span>Contacts</span>
        <span>To review</span>
        <span>Drafts</span>
        <span />
      </div>
      {space.batches.slice(0, limit).map((b) => {
        const people = space.people.filter((p) => p.batchId === b.id)
        const name =
          filterLabels(b.filters).length || b.name !== space.topics ? b.name : 'Saved search'
        const date = dateLabel(b.date)
        return (
          <div className="ox-history-row" key={b.id}>
            <button
              type="button"
              className="ox-history-open"
              aria-label={'View batch · ' + date + ' · ' + name}
              onClick={() => go({ page: 'Contacts', batch: b.id })}
            >
              <Glyph name="history" size={16} />
              {date}
            </button>
            <span title={name}>
              {name}
              {b.stopped ? ' · Stopped' : running?.batchId === b.id ? ' · Searching' : ''}
            </span>
            <span>{people.length}</span>
            <span>{people.filter((p) => p.decision === 'Needs review').length}</span>
            <span>{people.filter((p) => p.draft).length}</span>
            <div className="ox-history-actions">
              <button
                type="button"
                title="Use these filters, approval mode and batch size"
                aria-label={'Reuse settings from ' + date}
                onClick={() => reuse(b)}
              >
                <Glyph name="repeat" size={16} />
                Reuse
              </button>
              <Glyph name="arrowRight" size={17} />
            </div>
          </div>
        )
      })}
      {limit < space.batches.length && (
        <button className="ox-link" onClick={() => setLimit(limit + 6)}>
          Show {count(Math.min(space.batches.length - limit, 6), 'more batch', 'more batches')}
        </button>
      )}
    </section>
  )
}
export function Reach(): React.JSX.Element {
  const { live, space, data, search, running, route, change, notify } = useWorkspace()
  const original = space.batches.find((b) => b.id === route.batch)
  const [revision, reset] = useState(0)
  const [menuVersion, reopen] = useState(0)
  const [query, setQuery] = useState('')
  const [field, focusField] = useState<Facet>()
  const [editing, editSpace] = useState(false)
  const compose = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const pending = space.pending ?? {
    amount: String(original?.size ?? space.size),
    mode: original?.mode ?? space.mode,
    filters: original?.filters ?? noFilters
  }
  const { filters, amount, mode } = pending
  const keywords = terms(filters.keywords)
  const preview = { ...filters, keywords: uniqueTerms([...keywords, query.trim()]).join(', ') }
  const typing = query.trim().length >= 2
  const locations = useDirectory('location', query, typing)
  const subjects = useDirectory('topic', query, typing)
  const jobs = useDirectory('role', query, typing)
  const abilities = useDirectory('skill', query, typing)
  const universities = useDirectory(
    space.goal === 'Research' ? 'institution' : undefined,
    query,
    typing
  )
  const topics = uniqueTerms([...terms(space.topics), ...terms(data.profile.interests)])
  const directory = !!live
  const first = space.batches.length === 0
  const lookupKey = directory
    ? JSON.stringify({ ...researchQuery(space, preview), ...(live ? { goal: space.goal } : {}) })
    : ''
  const preceding = directory
    ? space.batches.find(
        (b) =>
          b.criteria &&
          JSON.stringify(b.criteria) === lookupKey &&
          b.filters.perOrg === preview.perOrg &&
          b.filters.minScore === preview.minScore &&
          b.filters.exclude === preview.exclude &&
          b.filters.newOnly === preview.newOnly
      )
    : undefined
  const continuing = !!preceding && !preceding.progress?.exhausted
  const facets = filterKeys.filter((k) => !!filters[k])
  const constrained = !!(facets.length || query.trim() || keywords.length)
  const org = space.goal === 'Research' ? 'Institution' : 'Company'
  const items: Suggestion[] = [
    ...topics.map((value) => ({ value, icon: 'tag' as const, note: 'Topic' })),
    ...typicalRegions.map((value) => ({
      value,
      icon: 'location' as const,
      kind: 'region',
      preferred: typicalRegions.includes(value),
      note: 'Location'
    })),
    ...uniqueTerms([
      ...(space.goal === 'Research' ? schools : [...space.people.map((p) => p.org), ...companies])
    ]).map((value) => ({
      value,
      icon: 'school' as const,
      kind: 'organization',
      note: org
    }))
  ]
  // Interleave equally relevant matches so one large index can't fill the menu.
  for (let i = 0; i < 6; i++) {
    if (subjects[i]) items.push({ ...subjects[i], note: 'Topic' })
    if (locations[i]) items.push({ ...locations[i], kind: 'region', note: 'Location' })
    if (universities[i]) items.push({ ...universities[i], kind: 'organization', note: org })
    if (abilities[i]) items.push({ ...abilities[i], note: 'Skill' })
    if (jobs[i]) items.push({ ...jobs[i], kind: 'roles', note: 'Role' })
  }
  if (!query) {
    // Give each kind of refinement one visible starting point before the user types.
    const featured = [
      items.find((s) => s.kind === 'region'),
      items.find((s) => s.kind === 'organization')
    ]
    items.splice(2, 0, ...featured.filter((s): s is Suggestion => !!s))
  }
  function edit(next: Partial<typeof pending>): void {
    change((s) => ({ ...s, pending: { ...(s.pending ?? pending), ...next } }))
  }
  function update(filters: Filters): void {
    edit({ filters })
  }
  function clear(): void {
    update(noFilters)
    setQuery('')
    reset(revision + 1)
  }
  function submit(values = keywords): void {
    if (!input.current?.validity.valid) {
      input.current?.focus()
      return
    }
    const next = { ...filters, keywords: values.join(', ') }
    search(
      next,
      Number(amount),
      mode,
      continuing && preceding?.progress?.deeper ? { deeper: true } : undefined
    )
  }
  function reuse(b: Batch): void {
    edit({ mode: b.mode, amount: String(b.size), filters: b.filters })
    setQuery('')
    reset(revision + 1)
    compose.current?.scrollIntoView({ block: 'nearest' })
    notify({
      text: 'Loaded settings from ' + dateLabel(b.date),
      action: 'Undo',
      run: () => {
        edit(pending)
        reset((n) => n + 1)
      }
    })
  }
  function showFilters(k: Facet): void {
    focusField(k)
  }
  useLayoutEffect(() => {
    if (field) compose.current?.querySelector<HTMLButtonElement>('.ox-filter-trigger')?.click()
  }, [field])
  const otherSearch = running && space.id !== running.spaceId
  return (
    <main className="ox-page ox-reach" data-first={first} aria-label="Reach">
      <div className="ox-page-title">
        <h1>{first ? 'Let’s start reaching' : 'Reach'}</h1>
        {live?.sharedDirectory && space.goal === 'Research' && <CatalogButton />}
      </div>
      <div className="ox-launch" ref={compose}>
        <div className="ox-target">
          <SpaceGlyph space={space} />
          <div>
            <div className="ox-caption">
              {space.goal === 'Research' &&
              (keywords.length || filters.organization || filters.region)
                ? 'This batch'
                : 'Saved search'}
            </div>
            <h2>
              {space.goal === 'Research' && keywords.length ? filters.keywords : space.topics}
            </h2>
            <div className="ox-facets">
              <span>
                <Glyph name="contacts" size={16} />
                {filters.roles || space.role}
              </span>
              <span>
                <Glyph name="location" size={16} />
                {filters.region ||
                  (space.goal === 'Research' && filters.organization
                    ? filters.organization
                    : space.location)}
              </span>
              <span>
                <Glyph name="school" size={16} />
                {filters.sources || space.source}
              </span>
              <span>
                <Glyph name="cap" size={16} />
                {space.level}
              </span>
            </div>
          </div>
          <Action icon="edit" className="push" size="small" onClick={() => editSpace(true)}>
            Edit search
          </Action>
        </div>
        <section className="ox-batch-setup" aria-label={first ? 'First batch' : 'Next batch'}>
          <div className="ox-composer-entry">
            <TokenField
              key={revision}
              inputRef={input}
              style="keywords"
              label="Batch keywords"
              placeholder={
                constrained
                  ? 'Add a topic or filter…'
                  : 'Narrow this batch by topic, location or ' + org.toLowerCase() + '…'
              }
              limit={220}
              values={keywords}
              suggestions={items}
              onQuery={setQuery}
              onChange={(items) => update({ ...filters, keywords: items.join(', ') })}
              onSelect={(item) => {
                if (item.kind === 'region' || item.kind === 'organization' || item.kind === 'roles')
                  update({
                    ...filters,
                    [item.kind]: uniqueTerms([...terms(filters[item.kind] || ''), item.value]).join(
                      ', '
                    )
                  })
              }}
              onSubmit={submit}
              prefix={facets.map((k) => (
                <span className="ox-token ox-facet" key={k}>
                  <button
                    type="button"
                    onClick={() => showFilters(k)}
                    aria-label={'Edit ' + describe(k, filters)}
                  >
                    <Glyph name={types[k]} size={15} />
                    {describe(k, filters)}
                  </button>
                  <button
                    type="button"
                    aria-label={'Remove ' + describe(k, filters)}
                    onClick={() => update({ ...filters, [k]: noFilters[k] })}
                  >
                    <Glyph name="close" size={13} />
                  </button>
                </span>
              ))}
            />
            {constrained && (
              <button
                type="button"
                className="ox-link"
                aria-label="Clear batch filters"
                onClick={clear}
              >
                Clear
              </button>
            )}
          </div>
          <div className="ox-run-controls">
            <Popup
              label="Batch filters"
              title="Batch filters"
              buttonClass="ox-filter-trigger"
              className="ox-filters"
              onDismiss={() => {
                reopen((n) => n + 1)
                focusField(undefined)
              }}
              trigger={
                <>
                  <Glyph name="plus" size={19} />
                  Filters
                </>
              }
            >
              {(close) => (
                <SearchFilters
                  key={menuVersion + JSON.stringify(filters)}
                  value={filters}
                  apply={update}
                  close={close}
                  initial={field}
                />
              )}
            </Popup>
            <Approval value={mode} select={(mode) => edit({ mode })} />
            <BatchSize key={amount} value={amount} select={(amount) => edit({ amount })} />
            <Action
              className="push ox-search-action"
              kind="primary"
              tail="upRight"
              aria-keyshortcuts="Meta+Enter Control+Enter"
              title="Find contacts (⌘ Return)"
              disabled={!running && preview.keywords.length > 220}
              onClick={() => submit()}
            >
              {running
                ? otherSearch
                  ? 'View active search'
                  : 'View search in progress'
                : directory
                  ? continuing
                    ? 'Find next ' + amount
                    : live && space.goal !== 'Research'
                      ? 'Search openings'
                      : 'Search directories'
                  : 'Find contacts'}
            </Action>
          </div>
        </section>
      </div>
      {directory && (
        <p className="ox-public-hint">
          {space.goal === 'Research'
            ? 'Public research search · Sends topics, keywords, location and institution filters to research indexes and university directories when you search.'
            : 'Checks employer job boards and public career pages. Only published hiring contacts can be emailed.'}
        </p>
      )}
      {first && <QuickFilters options={topics} filters={filters} setFilters={update} />}
      <History reuse={reuse} />
      {editing && <SpaceDrawer space={space} close={() => editSpace(false)} />}
    </main>
  )
}
