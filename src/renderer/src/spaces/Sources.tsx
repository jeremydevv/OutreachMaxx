import { useState, type FormEvent } from 'react'
import type { SpaceIdentity, DirectoryAction, DirectoryItem } from '../../../preload/spaces'
import type { ReachProgress } from '../../../preload/reach'
import { contactFingerprint, onlyNewContacts } from './contactIdentity'
import { errorText } from './connected'
import { Disclosure } from './Controls'
import { Glyph } from './Glyph'
import { count, noFilters } from './model'
import { matchResearch } from './publicResearch'
import { Action, Cancel, Modal } from './UI'
import { AccountSignIn } from '../onboarding/AccountSignIn'
import { useWorkspace } from './useWorkspace'

// Both paths recheck the original public page locally. A directory hit alone is
// never evidence for a draft or a reason to approve someone automatically.
function usePublicContact(): (who: SpaceIdentity) => Promise<void> {
  const { space, data, change, go, notify } = useWorkspace()
  return async (who) => {
    const row = await window.outreachmaxx!.spaces.verify(who)
    const [contact] = matchResearch([row], space, data.spaces, noFilters, 'Manual').matches
    if (!contact) throw Error('This person is already in ' + space.name + '.')
    contact.fingerprint = await contactFingerprint(contact)
    change((s) => ({ ...s, people: [...onlyNewContacts(s.people, [contact]), ...s.people] }))
    go({ page: 'Contacts', person: contact.id })
    notify({ text: 'Added ' + contact.name + ' for review' })
  }
}

export function VerifyContact({ close }: { close: () => void }): React.JSX.Element {
  const add = usePublicContact()
  const [busy, working] = useState(false)
  const [error, warn] = useState('')
  const fields = [
    ['name', 'Full name', 'text', 140],
    ['org', 'Organization', 'text', 160],
    ['role', 'Published role', 'text', 100],
    ['email', 'Work email', 'email', 254],
    ['website', 'Public profile URL', 'url', 1200]
  ] as const
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (busy) return
    const form = new FormData(event.currentTarget)
    const value = (key: string): string => String(form.get(key) || '').trim()
    working(true)
    warn('')
    try {
      await add({
        name: value('name'),
        org: value('org'),
        role: value('role'),
        email: value('email'),
        website: value('website')
      })
      close()
    } catch (e) {
      warn(errorText(e))
    } finally {
      working(false)
    }
  }
  return (
    <Modal title="Add a contact" onClose={close} locked={busy}>
      <form className="ox-live-form" onSubmit={(e) => void submit(e)}>
        <p className="ox-live-help">
          Use a university or employer page that lists this person’s name, role and email together.
        </p>
        {fields.map(([key, label, type, limit]) => (
          <label className="ox-field" key={key}>
            {label}
            <input
              type={type}
              name={key}
              maxLength={limit}
              required
              data-initial={key === 'name' ? '' : undefined}
              placeholder={type === 'url' ? 'https://…' : undefined}
              disabled={busy}
            />
          </label>
        ))}
        {error && (
          <p role="alert" className="ox-live-error">
            {error}
          </p>
        )}
        <div className="ox-modal-foot">
          <Cancel>Cancel</Cancel>
          <Action type="submit" kind="primary" disabled={busy}>
            {busy ? 'Checking profile…' : 'Verify and add'}
          </Action>
        </div>
      </form>
    </Modal>
  )
}

export function Openings({
  jobs,
  expanded
}: {
  jobs: NonNullable<ReachProgress['openings']>
  expanded: boolean
}): React.JSX.Element {
  const { notify } = useWorkspace()
  const [limit, show] = useState(6)
  async function visit(url: string): Promise<void> {
    try {
      await window.outreachmaxx!.spaces.openJob(url)
    } catch (e) {
      notify({
        text: errorText(e),
        action: 'Copy link',
        run: () => {
          void navigator.clipboard
            .writeText(url)
            .then(() => notify({ text: 'Link copied' }))
            .catch(() => notify({ text: 'Could not copy link' }))
        }
      })
    }
  }
  return (
    <Disclosure
      icon="briefcase"
      title={count(jobs.length, 'opening')}
      initial={expanded}
      detail="View the original postings"
      className="ox-openings"
    >
      {jobs.slice(0, limit).map((j) => (
        <button type="button" key={j.url} onClick={() => void visit(j.url)} title={j.url}>
          <span>
            <strong>{j.title}</strong>
            <small>{[j.org, j.location].filter(Boolean).join(' · ')}</small>
          </span>
          <Glyph name="link" size={16} />
        </button>
      ))}
      {jobs.length > limit && (
        <Action size="small" onClick={() => show(limit + 10)}>
          Show {Math.min(jobs.length - limit, 10)} more
        </Action>
      )}
    </Disclosure>
  )
}

const views = ['Find people', 'Share profiles', 'My contributions'] as const
type View = (typeof views)[number]

export function SharedDirectory({
  close,
  manage = false,
  disabled = false,
  signing = false
}: {
  close: () => void
  manage?: boolean
  disabled?: boolean
  signing?: boolean
}): React.JSX.Element {
  const { space, live } = useWorkspace()
  const canShare = live?.sharedDirectory === 'publish' && signing
  const tabs = views.filter(
    (label) =>
      label === 'My contributions' || (!disabled && (label !== 'Share profiles' || canShare))
  )
  const add = usePublicContact()
  const [page, view] = useState<View>(manage ? 'My contributions' : 'Find people')
  const [selected, pick] = useState<string[]>([])
  const [term, type] = useState(() =>
    (space.pending?.filters.organization || space.pending?.filters.keywords || space.topics)
      .split(',')[0]
      .trim()
      .slice(0, 100)
  )
  const [items, list] = useState<DirectoryItem[]>([])
  const [busy, working] = useState('')
  const [message, note] = useState('')
  const [error, warn] = useState('')
  const [confirm, review] = useState(false)
  const eligible = space.people.flatMap((p) => {
    const r = p.sourceIdentity
    if (
      !r ||
      r.email !== p.email ||
      !p.evidence?.emailConfirmed ||
      !p.evidence.roleConfirmed ||
      !/^https:\/\/[\w.-]+\.(edu|ac\.[a-z]{2}|edu\.[a-z]{2})\/[^?#@]*$/i.test(r.website)
    )
      return []
    return [r]
  })
  const sharing = eligible.filter((r) => selected.includes(r.email))
  function clear(): void {
    warn('')
    note('')
    review(false)
  }
  function change(next: View): void {
    clear()
    list([])
    pick([])
    view(next)
  }
  async function run(input: DirectoryAction): Promise<void> {
    if (busy) return
    working(input.action)
    warn('')
    note('')
    try {
      const result = await window.outreachmaxx!.spaces.directory(input)
      if (input.action === 'publish') {
        const pending = result.items.filter((r) => r.review === 'pending').length
        const live = result.items.length - pending
        note(
          [
            pending ? count(pending, 'profile') + ' awaiting review.' : '',
            live ? count(live, 'profile') + ' shared.' : '',
            result.rejected ? result.rejected + ' could not be verified.' : ''
          ]
            .filter(Boolean)
            .join(' ')
        )
        pick([])
        review(false)
      } else if (input.action === 'withdraw') {
        list((rows) => rows.filter((r) => !input.ids.includes(r.id)))
        note('Contribution withdrawn. Others may still share the same public profile.')
      } else {
        list(result.items)
        if (!result.items.length)
          note(
            input.action === 'mine'
              ? 'No active contributions.'
              : 'No matches yet. Try a different topic or university.'
          )
      }
    } catch (e) {
      warn(errorText(e))
    } finally {
      working('')
    }
  }
  async function importOne(row: DirectoryItem): Promise<void> {
    working(row.id)
    warn('')
    note('')
    try {
      await add({
        name: row.name,
        role: row.role,
        email: row.email,
        org: row.org,
        website: row.website
      })
      close()
    } catch (e) {
      warn(errorText(e))
    } finally {
      working('')
    }
  }
  const mine = page === 'My contributions'
  return (
    <Modal title="Shared catalog" onClose={close} locked={!!busy} className="ox-directory">
      <AccountSignIn mode="directory">
        {(email) => (
          <div className="ox-live-form">
            <div className="ox-directory-tabs" role="group" aria-label="Directory">
              {tabs.map((label) => (
                <button
                  type="button"
                  key={label}
                  aria-pressed={label === page}
                  disabled={!!busy}
                  onClick={() => change(label)}
                >
                  {label}
                </button>
              ))}
            </div>
            {page === 'Find people' && (
              <>
                <form
                  className="ox-directory-search"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void run({ action: 'search', query: term.trim(), limit: 12 })
                  }}
                >
                  <input
                    aria-label="Search shared profiles"
                    placeholder="Topic, professor or university"
                    value={term}
                    minLength={3}
                    maxLength={100}
                    disabled={!!busy}
                    onChange={(e) => {
                      type(e.target.value)
                      list([])
                      clear()
                    }}
                    required
                  />
                  <Action type="submit" kind="primary" disabled={!!busy || term.trim().length < 3}>
                    {busy === 'search' ? 'Searching…' : 'Search'}
                  </Action>
                </form>
                <p className="ox-live-help">
                  Search public faculty profiles shared by members. Adding someone checks their
                  university page again for {space.name}.
                </p>
              </>
            )}
            {mine && (
              <div className="ox-inline">
                <span className="ox-live-help">Profiles you’ve shared from any Space.</span>
                <Action
                  className="push"
                  size="small"
                  disabled={!!busy}
                  onClick={() => void run({ action: 'mine' })}
                >
                  {busy === 'mine' ? 'Checking…' : 'Load contributions'}
                </Action>
              </div>
            )}
            {page === 'Share profiles' ? (
              <>
                <p className="ox-live-help">
                  {!eligible.length
                    ? 'No eligible faculty profiles here yet. Find contacts from a university directory first.'
                    : confirm
                      ? 'Your device signs this submission. New profiles stay private until reviewed, then appear in search for up to 30 days. You can withdraw at any time.'
                      : 'Choose up to five verified profiles from ' +
                        space.name +
                        '. Only the original published details below are shared.'}
                </p>
                <div className="ox-directory-rows">
                  {(confirm ? sharing : eligible).map((r) => (
                    <label key={r.email}>
                      {!confirm && (
                        <input
                          type="checkbox"
                          checked={selected.includes(r.email)}
                          disabled={!!busy || (!selected.includes(r.email) && selected.length >= 5)}
                          onChange={(e) =>
                            pick(
                              e.target.checked
                                ? [...selected, r.email]
                                : selected.filter((id) => id !== r.email)
                            )
                          }
                        />
                      )}
                      <span>
                        <strong>{r.name}</strong>
                        <small>
                          {r.role} · {r.org}
                        </small>
                        <small>{r.email}</small>
                        <small>{r.website}</small>
                      </span>
                    </label>
                  ))}
                </div>
              </>
            ) : (
              <div className="ox-directory-rows">
                {items.map((r) => {
                  const present = space.people.some(
                    (p) => p.email.toLowerCase() === r.email.toLowerCase()
                  )
                  return (
                    <div key={r.id}>
                      <span>
                        <strong>{r.name}</strong>
                        <small>
                          {r.role} · {r.org}
                        </small>
                        {mine && (
                          <small className="ox-directory-state" data-review={r.review}>
                            {r.review === 'pending'
                              ? 'Awaiting review · Private'
                              : r.review === 'paused'
                                ? 'Sharing paused · Private'
                                : 'Published'}
                          </small>
                        )}
                        {r.area && <small>{r.area}</small>}
                        <small>
                          {r.email} · {new Date(r.checkedAt).toLocaleDateString()}
                        </small>
                        <small>{r.website}</small>
                      </span>
                      {mine ? (
                        <Action
                          size="small"
                          disabled={!!busy}
                          onClick={() => void run({ action: 'withdraw', ids: [r.id] })}
                        >
                          Withdraw
                        </Action>
                      ) : (
                        <Action
                          size="small"
                          disabled={!!busy || present}
                          onClick={() => void importOne(r)}
                        >
                          {present ? 'In Space' : busy === r.id ? 'Checking…' : 'Verify and add'}
                        </Action>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
            {message && (
              <p role="status" className="ox-live-help">
                {message}
              </p>
            )}
            {error && (
              <p role="alert" className="ox-live-error">
                {error}
              </p>
            )}
            <div className="ox-modal-foot">
              <small className="ox-directory-member" title={email}>
                {email}
              </small>
              {confirm ? (
                <Action disabled={!!busy} onClick={clear}>
                  Back
                </Action>
              ) : (
                <Cancel>Close</Cancel>
              )}
              {page === 'Share profiles' && !!eligible.length && (
                <Action
                  kind="primary"
                  disabled={!!busy || !sharing.length}
                  onClick={() =>
                    confirm ? void run({ action: 'publish', people: sharing }) : review(true)
                  }
                >
                  {busy
                    ? 'Verifying…'
                    : confirm
                      ? 'Share ' + count(sharing.length, 'profile')
                      : 'Review selection'}
                </Action>
              )}
            </div>
          </div>
        )}
      </AccountSignIn>
    </Modal>
  )
}
