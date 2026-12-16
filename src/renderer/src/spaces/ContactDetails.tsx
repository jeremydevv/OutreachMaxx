import { AIConnection } from './LiveConnections'
import { identity, connected, errorText } from './connected'
import { PaperLink } from '../components/ResearchReferences'
import { Choice } from './Controls'
import { ContactRecord, EditDetails } from './ContactRecord'
import { TokenField } from './TokenField'
import { tagSuggestions, uniqueTerms } from './tokens'
import { useLayoutEffect, useState, useRef } from 'react'
import { Glyph } from './Glyph'
import { Action, Badge, Popup, StageBadge } from './UI'
import {
  canApproveContact,
  address,
  service,
  suggestedSender,
  type AccountId,
  lastIncoming,
  needsReply,
  newDraft,
  restoreStage,
  stages,
  stageChange,
  type Contact,
  type Stage
} from './model'
import { useWorkspace } from './useWorkspace'

export function StatusPicker({
  person,
  compact = false
}: {
  person: Contact
  compact?: boolean
}): React.JSX.Element | null {
  const { patch, notify } = useWorkspace()
  if (!person.stage || person.pendingDecision) return null
  const current = person.stage
  function choose(stage: Stage): void {
    if (stage === current) return
    patch(person.id, stageChange(person, stage))
    notify({
      text: 'Moved to ' + stage,
      action: 'Undo',
      run: () =>
        patch(person.id, {
          stage: current,
          priorStage: person.priorStage,
          manual: person.manual,
          keepActive: person.keepActive,
          unread: person.unread
        })
    })
  }
  return (
    <Popup
      label={'Change status: ' + (compact ? person.name : current)}
      buttonClass={compact ? 'ox-control' : 'ox-stage-button'}
      className="ox-stage-menu"
      align="right"
      trigger={
        compact ? (
          <Glyph name="dots" />
        ) : (
          <>
            <StageBadge stage={current} />
            <Glyph name="choice" size={15} />
          </>
        )
      }
    >
      {(close) => (
        <>
          <div className="ox-caption">Move conversation</div>
          {stages.map((stage) => (
            <button
              type="button"
              key={stage}
              className="ox-menu-item"
              aria-pressed={stage === current}
              onClick={() => {
                choose(stage)
                close()
              }}
            >
              <StageBadge stage={stage} />
              {stage === current && <Glyph name="check" size={16} />}
            </button>
          ))}
          {current === 'Archived' && (
            <button
              className="ox-menu-item"
              onClick={() => {
                choose(restoreStage(person))
                close()
              }}
            >
              <Glyph name="undo" />
              Restore
            </button>
          )}
          {person.manual && (
            <button
              className="ox-menu-item"
              onClick={() => {
                patch(person.id, { manual: false })
                notify({ text: 'Automatic sorting resumed' })
                close()
              }}
            >
              <Glyph name="sync" />
              Resume sorting
            </button>
          )}
        </>
      )}
    </Popup>
  )
}
function ContactTags({
  person,
  onFilter
}: {
  person: Contact
  onFilter: (tag: string) => void
}): React.JSX.Element {
  const { space, patch, notify, change } = useWorkspace()
  const existing = person.tags
  const names = tagSuggestions(space.people)
  function edit(tags: string[]): void {
    const removed = existing.filter((t) => !tags.includes(t))
    patch(person.id, { tags })
    if (removed.length)
      notify({
        text: 'Tag removed',
        action: 'Undo',
        run: () =>
          change((s) => ({
            ...s,
            people: s.people.map((c) =>
              c.id === person.id ? { ...c, tags: uniqueTerms([...c.tags, ...removed]) } : c
            )
          }))
      })
  }
  return (
    <section className="ox-person-tags">
      <div className="ox-inline">
        <h3>Tags</h3>
        {needsReply(person) && <Badge tone="amber">Needs reply</Badge>}
      </div>
      <TokenField
        label="Add tag"
        style="tags"
        placeholder="Add tag…"
        suggestions={names}
        values={existing}
        onChange={edit}
        onFilter={onFilter}
        perItem={30}
        limit={900}
      />
    </section>
  )
}
function MatchEvidence({ person: p }: { person: Contact }): React.JSX.Element {
  const { live, change, notify } = useWorkspace()
  const [checking, setChecking] = useState(false)
  const [issue, warn] = useState('')
  async function verify(): Promise<void> {
    if (checking) return
    setChecking(true)
    warn('')
    const who = identity(p)
    try {
      const found = await connected()!.verify(who)
      change((space) => ({
        ...space,
        people: space.people.map((person) => {
          if (person.id !== p.id || JSON.stringify(identity(person)) !== JSON.stringify(who))
            return person
          const fieldOrigins = { ...person.fieldOrigins }
          for (const field of ['name', 'role', 'org', 'website'] as const)
            delete fieldOrigins[field]
          return {
            ...person,
            evidence: found.evidence,
            verified: true,
            fieldOrigins,
            source: found.source,
            sourceIdentity: { ...who, website: found.website },
            website: found.website,
            directoryValues: undefined,
            decision: 'Needs review'
          }
        })
      }))
      notify({ text: 'Profile verified. Review the contact before drafting.' })
    } catch (e) {
      warn(errorText(e))
    } finally {
      setChecking(false)
    }
  }
  return (
    <section>
      <div className="ox-inline">
        <h3>
          {p.fieldOrigins?.name ||
          p.fieldOrigins?.org ||
          p.fieldOrigins?.website ||
          p.fieldOrigins?.role ||
          p.fieldOrigins?.area ||
          p.fieldOrigins?.region
            ? 'Original match'
            : 'Why this match'}
        </h3>
        <Badge tone="blue">{p.score} / 100</Badge>
      </div>
      <p>{p.rationale}</p>
      <small className="ox-source">
        <Glyph name="bookmark" size={14} />
        {p.source}
      </small>
      {p.evidence && (
        <div className="ox-evidence">
          <small>Checked {new Date(p.evidence.checkedAt).toLocaleDateString()}</small>
          <dl>
            <div>
              <dt>Email</dt>
              <dd>
                {p.fieldOrigins?.name || p.fieldOrigins?.org || p.fieldOrigins?.website
                  ? 'Recheck after edit'
                  : p.evidence.emailConfirmed
                    ? 'Listed for this person'
                    : 'Check address'}
              </dd>
            </div>
            <div>
              <dt>Role</dt>
              <dd>
                {p.fieldOrigins?.role
                  ? 'Edited locally'
                  : p.evidence.roleConfirmed
                    ? 'Listed on source'
                    : 'Review role'}
              </dd>
            </div>
            <div>
              <dt>Student eligibility</dt>
              <dd>{p.evidence.eligibility}</dd>
            </div>
          </dl>
          {!canApproveContact(p) && !p.messages.length && (
            <div>
              <p>
                {live
                  ? 'Check the name, email and exact role against the public profile.'
                  : 'Approval requires a university listing that confirms this person’s name, role and email.'}
              </p>
              {live && p.website && p.source !== 'Public job posting' && (
                <Action size="small" disabled={checking} onClick={() => void verify()}>
                  {checking ? 'Checking…' : 'Verify profile'}
                </Action>
              )}
              {issue && (
                <p role="alert" className="ox-live-error">
                  {issue}
                </p>
              )}
            </div>
          )}
          {p.evidence.paperTitle && (
            <p>
              Related publication · {p.evidence.paperTitle}{' '}
              {p.evidence.paperUrl && <PaperLink url={p.evidence.paperUrl} />}
            </p>
          )}
          {p.evidence.excerpt && <blockquote>{p.evidence.excerpt}</blockquote>}
        </div>
      )}
    </section>
  )
}

export function ContactDetails({
  person,
  actions = false,
  onFilter
}: {
  person: Contact
  actions?: boolean
  onFilter: (name: string) => void
}): React.JSX.Element {
  const { patch, space, go, data, notify, live } = useWorkspace()
  const [choosingModel, setChoosingModel] = useState(false)
  const [editing, setEditing] = useState<false | 'name' | 'area'>(false)
  const p = person
  function prepare(): void {
    if (live && !p.draft) {
      void live.compose([p], space)
      return
    }
    if (!p.draft)
      patch(p.id, {
        draft: newDraft(p, space, data.profile, data.prefs.sender, data.prefs.chatgpt),
        decision: 'Ready'
      })
    go({ page: 'Drafts', person: p.id })
  }
  const focusEditor = useRef(false)
  function edit(open: boolean, initial: 'name' | 'area' = 'name'): void {
    focusEditor.current = true
    setEditing(open ? initial : false)
  }
  useLayoutEffect(() => {
    if (!focusEditor.current) return
    focusEditor.current = false
    const root =
      document.querySelector<HTMLElement>('dialog[open] .ox-details') ??
      document.querySelector<HTMLElement>('.ox-mail-details .ox-details')
    const scroll = root?.closest('.ox-drawer-scroll,dialog')
    scroll?.scrollTo(0, 0)
    root
      ?.querySelector<HTMLElement>(editing ? '[data-initial]' : '[aria-label="Edit contact"]')
      ?.focus({ preventScroll: editing !== 'area' })
  }, [editing])
  const accounts = data.prefs.accounts
  const suggestion = data.prefs.suggestAccount !== false ? suggestedSender(p, accounts) : undefined
  const sender = p.sender || p.draft?.sender || data.prefs.sender
  function setSender(value: string): void {
    const next = value as AccountId
    patch(p.id, {
      sender: next || undefined,
      ...(p.draft ? { draft: { ...p.draft, sender: next || data.prefs.sender } } : {})
    })
  }
  if (editing)
    return (
      <div className="ox-details">
        <EditDetails person={p} initial={editing} close={() => edit(false)} />
      </div>
    )
  return (
    <div className="ox-details">
      <ContactRecord key={p.id} person={p} edit={() => edit(true)} />
      {actions &&
        live &&
        p.draftIssue &&
        !p.draft &&
        !p.messages.length &&
        p.decision === 'Ready' && (
          <section className="ox-draft-issue">
            <p role="status">{p.draftIssue}</p>
            <div className="ox-inline">
              <button type="button" className="ox-link" onClick={() => edit(true, 'area')}>
                {p.area ? 'Edit focus' : 'Add focus'}
              </button>
              {canApproveContact(p) && (
                <button
                  type="button"
                  className="ox-link"
                  disabled={!!(choosingModel || live.localPending || live.drafting)}
                  onClick={() => void live.compose([p], space, 'manual')}
                >
                  Write manually
                </button>
              )}
            </div>
          </section>
        )}
      {p.evidence && <MatchEvidence person={p} />}
      {actions && !p.draft?.held && !p.messages.length && accounts.length > 0 && (
        <section className="ox-contact-sender">
          <div className="ox-field">
            Send from
            <Choice
              label="Contact sender"
              value={p.sender || p.draft?.sender || ''}
              onChange={setSender}
              options={[
                { value: '', label: 'Default · ' + address(data.prefs.sender) },
                ...(!accounts.includes(sender)
                  ? [{ value: sender, label: address(sender) + ' · Disconnected', disabled: true }]
                  : []),
                ...accounts.map((a) => ({
                  value: a,
                  label: address(a),
                  detail: service(a) + (a === suggestion ? ' · Suggested' : '')
                }))
              ]}
            />
          </div>
          {suggestion && sender !== suggestion && !p.sender && (
            <button type="button" className="ox-sender-tip" onClick={() => setSender(suggestion)}>
              <Glyph name="school" size={16} /> Use {address(suggestion)} for {p.org}
            </button>
          )}
        </section>
      )}
      {p.previous && (
        <div className="ox-caution">
          <Glyph name="info" />
          <span>Previously contacted in {p.previous}.</span>
        </div>
      )}
      {p.stage && !p.pendingDecision && (
        <section>
          <div className="ox-inline">
            <h3>Status</h3>
            <StatusPicker person={p} />
          </div>
          {p.manual && <small>Manual status</small>}
          {p.stage === 'Pending' && (
            <small>
              {needsReply(p)
                ? 'They replied. Review their message.'
                : 'Waiting for the next reply.'}
            </small>
          )}
        </section>
      )}
      <ContactTags person={p} onFilter={onFilter} />
      {!p.evidence && <MatchEvidence person={p} />}
      <section>
        <label className="ox-field">
          Notes
          <textarea
            aria-label="Contact notes"
            rows={3}
            value={p.notes}
            placeholder="Add a private note"
            onChange={(e) => patch(p.id, { notes: e.target.value })}
          />
        </label>
      </section>
      {actions && (
        <div className="ox-detail-actions">
          {p.stage ? (
            <Action
              icon="mail"
              onClick={() => go({ page: lastIncoming(p) ? 'Inbox' : 'Sent', person: p.id })}
            >
              Open conversation
            </Action>
          ) : (
            <>
              {p.decision !== 'Skipped' && !p.draft && (
                <Action
                  onClick={() => {
                    patch(p.id, { decision: 'Skipped' })
                    notify({ text: 'Contact skipped' })
                  }}
                >
                  Skip
                </Action>
              )}
              {p.decision !== 'Ready' ? (
                <Action
                  kind="primary"
                  icon="check"
                  disabled={!canApproveContact(p)}
                  onClick={() => {
                    patch(p.id, { decision: 'Ready' })
                    notify({ text: 'Contact approved' })
                  }}
                >
                  Approve
                </Action>
              ) : (
                <>
                  {live && !p.draft && <AIConnection live={live} quick onBusy={setChoosingModel} />}
                  <Action
                    kind="primary"
                    icon="edit"
                    disabled={!p.draft && !!(choosingModel || live?.localPending || live?.drafting)}
                    onClick={prepare}
                  >
                    {p.draft ? 'Open draft' : 'Prepare draft'}
                  </Action>
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
