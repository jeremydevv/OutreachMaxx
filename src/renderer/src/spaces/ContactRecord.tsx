import { useRef, useState, useEffect, useEffectEvent, type FormEvent } from 'react'
import { identity, connected, errorText } from './connected'
import { Disclosure } from './Controls'
import { Glyph, type GlyphName } from './Glyph'
import { Action, Avatar, Badge, Control } from './UI'
import { useWorkspace } from './useWorkspace'
import {
  contactFields,
  decideDetail,
  editDetails,
  fieldKeys,
  validDetail,
  type ContactField,
  type ContactValues,
  type Update
} from './contactData'
import { dateLabel, type Contact } from './model'
import './contact-record.css'

const icons: Partial<Record<ContactField, GlyphName>> = {
  org: 'school',
  department: 'contacts',
  area: 'compass',
  region: 'location',
  phone: 'phone',
  website: 'link',
  otherEmail: 'mail'
}
const placeholders: Partial<Record<ContactField, string>> = {
  otherEmail: 'Secondary address',
  phone: 'Optional',
  website: 'example.org',
  linkedIn: 'linkedin.com/in/…',
  department: 'Team or department'
}
// Re-encode a small square so no location or other source metadata is retained.
async function thumbnail(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024)
    throw Error()
  const img = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 160
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, 160, 160)
    const side = Math.min(img.width, img.height)
    ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 160, 160)
    return canvas.toDataURL('image/jpeg', 0.85)
  } finally {
    img.close()
  }
}

function EditDetails({
  person: p,
  initial,
  close
}: {
  person: Contact
  initial: 'name' | 'area'
  close: () => void
}): React.JSX.Element {
  const { patch, notify } = useWorkspace()
  const picker = useRef<HTMLInputElement>(null)
  const [photo, setPhoto] = useState(p.photo)
  const [reading, working] = useState(false)
  const [error, setError] = useState(false)
  async function choose(file: File): Promise<void> {
    setError(false)
    working(true)
    try {
      setPhoto(await thumbnail(file))
    } catch {
      setError(true)
    } finally {
      working(false)
    }
  }
  const [values, edit] = useState<ContactValues>(p.edits || {})
  const value = (field: ContactField): string => values[field] ?? p[field] ?? ''
  const invalid = fieldKeys.find((f) => !validDetail(f, value(f).trim()))
  function update(f: ContactField, v: string): void {
    const next = { ...values, [f]: v }
    edit(next)
    patch(p.id, { edits: next })
  }
  function submit(e: FormEvent): void {
    e.preventDefault()
    if (invalid || reading) return
    const changes = {
      ...editDetails(p, values),
      photo,
      photoEdited: photo !== p.photo || p.photoEdited
    }
    const prior = Object.fromEntries(Object.keys(changes).map((k) => [k, p[k as keyof Contact]]))
    patch(p.id, { ...changes, edits: undefined })
    close()
    notify({ text: 'Contact saved', action: 'Undo', run: () => patch(p.id, prior) })
  }
  return (
    <form className="ox-person-form" onSubmit={submit}>
      <div className="ox-detail-title">
        <Avatar name={p.name} photo={photo} large />
        <div>
          <h2>Edit contact</h2>
          <small>{p.email}</small>
        </div>
      </div>
      <div className="ox-inline">
        <input
          type="file"
          ref={picker}
          hidden
          aria-label="Contact photo"
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void choose(file)
            e.target.value = ''
          }}
        />
        <button
          className="ox-link"
          type="button"
          disabled={reading}
          onClick={() => picker.current?.click()}
        >
          <Glyph name="upload" size={15} />
          {photo ? 'Change photo' : 'Add photo'}
        </button>
        {photo && (
          <button
            type="button"
            className="ox-link"
            disabled={reading}
            onClick={() => {
              setPhoto(undefined)
              setError(false)
            }}
          >
            Remove photo
          </button>
        )}
      </div>
      {error && <small role="alert">Choose a readable PNG, JPEG or WebP up to 8 MB.</small>}
      {fieldKeys.map((f) => (
        <label className="ox-field" key={f}>
          <span>
            {contactFields[f]}
            {p.fieldOrigins?.[f] && <small>{p.fieldOrigins[f]}</small>}
          </span>
          {f === 'history' ? (
            <textarea
              rows={3}
              aria-label={contactFields[f]}
              value={value(f)}
              placeholder="Previous roles, one per line"
              maxLength={900}
              onChange={(e) => update(f, e.target.value)}
            />
          ) : (
            <input
              aria-label={contactFields[f]}
              maxLength={160}
              autoComplete="off"
              placeholder={placeholders[f]}
              value={value(f)}
              required={['name', 'role', 'org'].includes(f)}
              data-initial={f === initial ? '' : undefined}
              aria-invalid={invalid === f || undefined}
              onChange={(e) => update(f, e.target.value)}
            />
          )}
        </label>
      ))}
      <small>The original address stays linked to this conversation.</small>
      <div className="ox-person-form-foot">
        {invalid && <div role="alert">Check {contactFields[invalid].toLowerCase()}.</div>}
        <Action
          onClick={() => {
            patch(p.id, { edits: undefined })
            close()
          }}
        >
          Cancel
        </Action>
        <Action type="submit" kind="primary" disabled={!!invalid || reading}>
          Save contact
        </Action>
      </div>
    </form>
  )
}

function Detail({
  value,
  label,
  icon,
  origin,
  person,
  copy = false
}: {
  value: string
  label: string
  icon: GlyphName
  origin?: string
  copy?: boolean
  person?: Contact
}): React.JSX.Element {
  const { live, notify } = useWorkspace()
  const external = live && person && icon === 'link'
  const [status, show] = useState<'copied' | 'select'>()
  const text = useRef<HTMLSpanElement>(null)
  async function copyValue(): Promise<void> {
    try {
      await navigator.clipboard.writeText(value)
      show('copied')
    } catch {
      if (text.current) document.getSelection()?.selectAllChildren(text.current)
      show('select')
    }
    setTimeout(() => show(undefined), 1700)
  }
  return (
    <div className="ox-data-field" title={label + (origin ? ' · ' + origin : '')}>
      <Glyph name={icon} size={16} />
      <span ref={text}>
        {external ? (
          <button
            type="button"
            className="ox-source-url"
            title={'Open ' + label.toLowerCase()}
            onClick={() => {
              const api = connected()!
              const open =
                person.source === 'Public job posting' && value === person.website
                  ? api.openJob(value)
                  : api.openProfile(value, identity(person))
              void open.catch((e) => notify({ text: errorText(e) }))
            }}
          >
            {value}
          </button>
        ) : (
          value
        )}
      </span>
      {origin === 'Signature' && (
        <span role="img" aria-label="From email signature" className="ox-data-origin">
          <Glyph name="sync" size={13} />
        </span>
      )}
      {copy && (
        <Control
          label={'Copy ' + label.toLowerCase()}
          icon={status === 'copied' ? 'check' : 'duplicate'}
          onClick={() => void copyValue()}
          size={15}
        />
      )}
      {status && <small role="status">{status === 'copied' ? 'Copied' : 'Press ⌘C to copy'}</small>}
    </div>
  )
}

export function ContactRecord({
  person: p,
  edit
}: {
  person: Contact
  edit: () => void
}): React.JSX.Element {
  const { space, patch, notify, live, data, change } = useWorkspace()
  const [checking, check] = useState(false)
  const [sourceNote, note] = useState('')
  const [attempt, refresh] = useState(0)
  const canRead =
    !!live &&
    !!p.website &&
    p.role !== 'Hiring office' &&
    p.source !== 'Public job posting' &&
    !p.edits
  const auto = data.prefs.autoDetails !== false
  const enrich = useEffectEvent((manual: boolean) => {
    const api = connected()
    if (!api || !canRead || (!manual && (!auto || Date.now() - (p.publicChecked || 0) < 86400000)))
      return
    const publicId = p.sourceIdentity || identity(p)
    let active = true
    const timer = setTimeout(
      () => {
        if (!active) return
        check(true)
        note('')
        void api
          .details(publicId)
          .then(async (result) => {
            let image: string | undefined
            if (result.photo && result.photo.startsWith('data:image/')) {
              try {
                const [header, bytes] = result.photo.split(',')
                const file = new File(
                  [Uint8Array.from(atob(bytes), (b) => b.charCodeAt(0))],
                  'photo',
                  { type: header.split(';')[0].slice(5) }
                )
                image = await thumbnail(file)
              } catch {
                /* A broken photograph need not discard the career details. */
              }
            }
            if (!active) return
            change((s) => ({
              ...s,
              people: s.people.map((person) => {
                if (person.id !== p.id || person.email !== publicId.email || person.edits)
                  return person
                const next = {
                  ...person,
                  publicChecked: result.checkedAt,
                  fieldOrigins: { ...person.fieldOrigins }
                }
                if (image && !person.photoEdited) next.photo = image
                for (const k of ['history', 'linkedIn'] as const) {
                  if (
                    result[k] &&
                    validDetail(k, result[k]) &&
                    (!person[k] || person.fieldOrigins?.[k] === 'Public profile') &&
                    !['You', 'Confirmed'].includes(person.fieldOrigins?.[k] || '')
                  ) {
                    next[k] = result[k]
                    next.fieldOrigins[k] = 'Public profile'
                  }
                }
                return next
              })
            }))
            if (manual)
              note(
                image || result.linkedIn || result.history
                  ? 'Public details checked.'
                  : 'No extra details published.'
              )
          })
          .catch(() => {
            if (active && manual) note('Could not confirm a matching public profile.')
          })
          .finally(() => {
            if (active) check(false)
          })
      },
      manual ? 0 : 450
    )
    return () => {
      active = false
      clearTimeout(timer)
    }
  })
  useEffect(() => enrich(attempt > 0), [attempt, canRead, p.id, auto])

  const pending = p.suggestions || []
  function choose(u: Update, accept: boolean): void {
    patch(p.id, decideDetail(p, u, accept))
    notify({
      text: accept ? 'Updated ' + contactFields[u.field].toLowerCase() : 'Kept saved value',
      action: 'Undo',
      run: () =>
        patch(p.id, {
          [u.field]: p[u.field],
          fieldOrigins: p.fieldOrigins,
          suggestions: p.suggestions,
          ignored: p.ignored
        })
    })
  }
  return (
    <>
      <div className="ox-detail-title">
        <Avatar name={p.name} photo={p.photo} large />
        <div>
          <h2>{p.name}</h2>
          <p>{p.role}</p>
        </div>
        <Control className="push" label="Edit contact" icon="edit" size={17} onClick={edit} />
      </div>
      {p.edits && (
        <button className="ox-link" onClick={edit}>
          Resume contact edits
        </button>
      )}
      <div className="ox-detail-meta">
        <Detail value={p.email} icon="mail" label="Email" copy />
        <Disclosure
          icon={space.goal === 'Research' ? 'school' : 'briefcase'}
          title={p.org}
          className="ox-career"
        >
          <div className="ox-career-current">
            <strong>{p.role}</strong>
            <small>Current · {p.org}</small>
          </div>
          {p.history?.split(/\r?\n/).map((row, i) =>
            row.trim() ? (
              <div key={i} className="ox-past-role">
                {row}
              </div>
            ) : null
          )}
          {p.linkedIn && (
            <Detail
              person={p}
              value={p.linkedIn}
              icon="link"
              label="LinkedIn profile"
              origin={p.fieldOrigins?.linkedIn}
              copy
            />
          )}
          {canRead && (
            <div className="ox-public-details">
              <button
                type="button"
                disabled={checking}
                className="ox-link"
                onClick={() => refresh((v) => v + 1)}
              >
                <Glyph name="sync" size={14} />
                {checking ? 'Checking profile…' : 'Refresh public details'}
              </button>
              {sourceNote ? (
                <small role="status">{sourceNote}</small>
              ) : p.publicChecked ? (
                <small>Source checked {dateLabel(p.publicChecked)}</small>
              ) : null}
            </div>
          )}
          <button type="button" className="ox-link" onClick={edit}>
            {p.history || p.linkedIn ? 'Edit career history' : 'Add past roles or LinkedIn'}
          </button>
        </Disclosure>
        {(['department', 'area', 'region', 'phone', 'website', 'otherEmail'] as const).map((f) =>
          p[f] ? (
            <Detail
              key={f}
              person={p}
              value={p[f]!}
              label={contactFields[f]}
              icon={icons[f]!}
              origin={p.fieldOrigins?.[f] || p.source}
              copy={['phone', 'website', 'otherEmail'].includes(f)}
            />
          ) : null
        )}
      </div>
      {p.contactUpdatedAt && (
        <small className="ox-last-update">
          <Glyph name="sync" size={14} />
          Updated from signature · {dateLabel(p.contactUpdatedAt, true)}
        </small>
      )}
      {pending.length > 0 && (
        <div className="ox-contact-changes">
          <div className="ox-inline">
            <strong>From the latest signature</strong>
            <Badge tone="blue">{pending.length}</Badge>
          </div>
          {pending.map((u) => (
            <div className="ox-contact-change" key={u.field}>
              <small>
                {contactFields[u.field]} · Saved as {p[u.field] || 'blank'}
              </small>
              <strong>{u.value}</strong>
              <div>
                <button
                  className="ox-link"
                  aria-label={'Keep ' + contactFields[u.field].toLowerCase()}
                  onClick={() => choose(u, false)}
                >
                  Keep mine
                </button>
                <Action size="small" aria-label={'Use ' + u.value} onClick={() => choose(u, true)}>
                  Use update
                </Action>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  )
}
export { EditDetails }
