import { ExperienceEditor, ExperienceList } from './ExperienceEditor'
import { tidyExperience } from './experience'
import { useState, type FormEvent } from 'react'
import { Cancel, Action, Avatar, Badge, Control, Modal } from './UI'
import { Choice, Disclosure } from './Controls'
import { SuggestInput, TokenField } from './TokenField'
import { interests, skills, terms, uniqueTerms } from './tokens'
import { courseSuggestions } from './catalog/courses'
import { Glyph } from './Glyph'
import { useWorkspace } from './useWorkspace'
import { count, levels, type Profile as ProfileData } from './model'
import {
  academicSummary,
  allHighlights,
  defaultHighlights,
  draftFacts,
  gradeSummary,
  highlightLabels,
  makePrimary,
  type DraftSource,
  rankSummary,
  sameSchool,
  schoolDescription,
  schoolOf,
  selectedHighlights,
  withPrimary,
  type AcademicField,
  type Education,
  type Highlight
} from './education'
import { DocumentImport } from './DocumentImport'
import './profile.css'

const sectionTitles = {
  skills: 'Interests and skills',
  projects: 'Projects and experience',
  signature: 'Email signature'
}
type ProfileSection = keyof typeof sectionTitles

interface EditorProps {
  section?: ProfileSection
  value: ProfileData
  onChange: (v: ProfileData) => void
  full?: boolean
}
type SchoolEditorProps = {
  value: Education
  onChange: (s: Education) => void
  required?: boolean
  children?: React.ReactNode
  simple?: boolean
  inline?: boolean
}

function SchoolFields({
  value,
  onChange,
  required,
  children,
  inline,
  simple
}: SchoolEditorProps): React.JSX.Element {
  function set(field: AcademicField, text: string, highSchool = false): void {
    const next = { ...value, [field]: text, origins: { ...value.origins } }
    delete next.origins[field]
    if (field === 'school' && highSchool && !value.level) next.level = 'High school'
    onChange(next)
  }
  function field(
    key: AcademicField,
    label: string,
    placeholder = '',
    maxLength = 160
  ): React.JSX.Element {
    if (['school', 'program', 'start', 'end', 'scale', 'awards'].includes(key)) {
      const year = new Date().getFullYear()
      const years = Array.from({ length: 80 }, (_, i) =>
        String(year + (key === 'end' ? 12 : 1) - i)
      ).sort(
        (a, b) =>
          Math.abs(+a - year - (key === 'end' ? 2 : -2)) -
          Math.abs(+b - year - (key === 'end' ? 2 : -2))
      )
      const suggestions =
        key === 'awards'
          ? [
              'Honor Roll',
              'National Honor Society',
              'AP Scholar',
              'AP Scholar with Distinction',
              'AP Scholar with Honor',
              'National Merit Semifinalist',
              'National Merit Finalist',
              'Science Olympiad',
              'Dean’s List',
              'President’s List',
              'Cum laude',
              'Magna cum laude',
              'Summa cum laude',
              'IB Diploma',
              'Phi Theta Kappa',
              'Science National Honor Society'
            ]
          : key === 'scale'
            ? ['4.0', '5.0', '100', '10', '7', '6.0']
            : key === 'start' || key === 'end'
              ? years
              : []
      return (
        <div className="ox-field">
          {label}
          <SuggestInput
            label={label}
            limit={maxLength}
            required={key === 'school' && required}
            placeholder={placeholder}
            value={value[key] || ''}
            directory={key === 'school' ? 'school' : key === 'program' ? 'program' : undefined}
            suggestions={suggestions}
            onChange={(v, option) => set(key, v, option?.directory === 'school')}
          />
        </div>
      )
    }
    return (
      <label className="ox-field">
        {label}
        <input
          maxLength={maxLength}
          required={key === 'school' && required}
          placeholder={placeholder}
          autoComplete="off"
          value={value[key] || ''}
          onChange={(e) => set(key, e.target.value)}
        />
      </label>
    )
  }
  const details = (
    <>
      {' '}
      <div className="ox-school-years">
        {field('program', 'Program or major', 'Optional')}
        {field('start', 'Start year', '2024', 4)}
        {field('end', 'Graduation year', '2028', 4)}
      </div>
      <div className="ox-field">
        Coursework
        <TokenField
          label="Coursework"
          directory="course"
          suggestions={courseSuggestions(value.level)}
          limit={900}
          values={terms(value.courses || '')}
          placeholder="Course name or code"
          onChange={(v) => set('courses', v.join(', '))}
        />
      </div>
      <div className="ox-grades">
        {field('grade', 'GPA or grade', '3.8', 12)}
        {field('scale', 'Scale', '4.0', 12)}
        <div className="ox-field">
          GPA type
          <Choice
            label="GPA type"
            value={value.gradeType || ''}
            options={[{ label: 'Not specified', value: '' }, 'Weighted', 'Unweighted']}
            onChange={(v) => set('gradeType', v)}
          />
        </div>
      </div>
      <div className="ox-pair">
        {field('rank', 'Class rank', '18', 10)}
        {field('classSize', 'Class size', '412', 10)}
      </div>
      {field('awards', 'Awards', 'Honors and distinctions')}
    </>
  )
  return (
    <>
      <div className="ox-pair ox-school-name">
        {field('school', 'School or organization', 'School name')}
        <div className="ox-field">
          Your level
          <Choice
            label="Your level"
            value={value.level}
            options={value.level ? levels : [{ label: 'Not specified', value: '' }, ...levels]}
            onChange={(v) => set('level', v)}
          />
        </div>
      </div>
      {children}
      {inline
        ? details
        : !simple && (
            <>
              <Disclosure
                title="Academic details"
                icon="cap"
                detail={
                  value.courses && !value.grade && !value.rank
                    ? count(terms(value.courses).length, 'course') +
                      ' · ' +
                      (value.end ? 'Class of ' + value.end : 'Program, grades and awards')
                    : academicSummary(value)
                }
                className="ox-academics"
                initial={required}
              >
                {details}
              </Disclosure>
            </>
          )}
    </>
  )
}

export function ProfileFields({
  value,
  onChange,
  full = false,
  section
}: EditorProps): React.JSX.Element {
  function update(
    key: 'name' | 'skills' | 'interests' | 'projects' | 'signature',
    text: string
  ): void {
    const next = { ...value, [key]: text, origins: { ...value.origins } }
    if (key === 'name' && value.signature === value.name) next.signature = text
    if (key !== 'signature') delete next.origins[key]
    onChange(next)
  }
  const subjects = (
    <div className="ox-field">
      Interests
      <TokenField
        label="Interests"
        directory="topic"
        limit={320}
        suggestions={interests}
        values={terms(value.interests)}
        onChange={(v) => update('interests', v.join(', '))}
        placeholder="Add subjects or fields of interest"
      />
    </div>
  )
  const abilities = (
    <div className="ox-field">
      Skills
      <TokenField
        label="Skills"
        directory="skill"
        values={terms(value.skills || '')}
        onChange={(v) => update('skills', v.join(', '))}
        suggestions={skills}
        limit={320}
        placeholder="Add a skill"
      />
    </div>
  )
  const projects = (
    <div>
      {!section && <h3>Projects and experience</h3>}
      <ExperienceEditor profile={value} onChange={onChange} />
    </div>
  )
  const signature = (
    <label className="ox-field">
      Email signature
      <textarea
        rows={2}
        maxLength={700}
        value={value.signature}
        placeholder={value.name}
        onChange={(e) => update('signature', e.target.value)}
      />
    </label>
  )
  if (section)
    return (
      <div className="ox-profile-fields">
        {section === 'skills' ? (
          <>
            {subjects}
            {abilities}
          </>
        ) : section === 'projects' ? (
          projects
        ) : (
          signature
        )}
      </div>
    )
  const more = (
    <>
      {abilities}
      {projects}
    </>
  )
  return (
    <div className="ox-profile-fields">
      <label className="ox-field">
        Full name
        <input
          data-initial=""
          required
          maxLength={92}
          value={value.name}
          autoComplete="name"
          onChange={(e) => update('name', e.target.value)}
        />
      </label>
      <SchoolFields
        simple={!full}
        value={schoolOf(value)}
        onChange={(school) => onChange(withPrimary(value, school))}
      >
        {subjects}
      </SchoolFields>
      {full &&
        value.otherSchools?.map((school, i) => (
          <Disclosure
            key={i}
            icon="school"
            title={school.school || 'Additional school'}
            detail={schoolDescription(school) || 'Additional school'}
          >
            <SchoolFields
              required
              inline
              value={school}
              onChange={(next) => {
                onChange({
                  ...value,
                  otherSchools: value.otherSchools?.map((v, j) => (i === j ? next : v))
                })
              }}
            />
          </Disclosure>
        ))}
      {full && (
        <>
          {more}
          {signature}
        </>
      )}
    </div>
  )
}

function Introduction({
  profile,
  full = false,
  inspect
}: {
  profile: ProfileData
  full?: boolean
  inspect: (field: DraftSource) => void
}): React.JSX.Element {
  const { data } = useWorkspace()
  const [recipient, change] = useState('')
  const choices = data.spaces.flatMap((space) =>
    space.people.slice(0, 8).map((person) => ({
      value: JSON.stringify([space.id, person.id]),
      label: person.name,
      detail: person.org,
      group: space.name,
      person,
      goal: space.goal
    }))
  )
  const audience = choices.find((item) => item.value === recipient) ?? choices[0]
  const origin = (field: DraftSource): string =>
    (field === 'name' ? 'Name' : highlightLabels[field]) +
    ' · ' +
    (profile.origins?.[field] ?? 'Profile')
  const facts = draftFacts(profile, audience?.person, audience?.goal)
  const excerpt = audience?.person.evidence?.excerpt?.trim() || audience?.person.area
  return (
    <div className="ox-copy-preview ox-draft-inputs">
      {audience &&
        (full ? (
          <div className="ox-preview-for">
            <strong>Recipient</strong>
            <Choice
              label="Preview recipient"
              options={choices}
              value={audience.value}
              onChange={change}
              icon="contacts"
            />
          </div>
        ) : (
          <strong>{audience.person.name}</strong>
        ))}
      {audience && (
        <div>
          <small>
            {audience.goal} · {audience.person.org}
          </small>
          {excerpt && (
            <p>
              {excerpt.slice(0, full ? 320 : 125)}
              {excerpt.length > (full ? 320 : 125) ? '…' : ''}
            </p>
          )}
        </div>
      )}
      <div className="ox-draft-facts">
        <strong>{audience ? 'Matching profile details' : 'Profile details'}</strong>
        {facts.length ? (
          facts.map(({ field, value }) => (
            <div key={field}>
              <small>{highlightLabels[field]}</small>
              <button
                type="button"
                className="ox-source-word"
                data-field={field}
                title={origin(field)}
                aria-label={origin(field) + ', ' + value}
                onClick={() => inspect(field)}
              >
                {value}
              </button>
            </div>
          ))
        ) : (
          <small>
            {selectedHighlights(profile).length
              ? 'No related details for this recipient.'
              : 'Select details to include in new drafts.'}
          </small>
        )}
      </div>
      {full && audience?.person.draft?.body && (
        <Disclosure title="Current draft" icon="edit" detail={audience.person.draft.subject}>
          <p className="ox-lines">{audience.person.draft.body}</p>
        </Disclosure>
      )}
    </div>
  )
}

function Highlights({
  p,
  initial,
  save,
  close
}: {
  p: ProfileData
  initial?: Highlight
  save: (v: ProfileData) => void
  close: () => void
}): React.JSX.Element {
  const { live } = useWorkspace()
  const [selected, setSelected] = useState<Highlight[]>(p.draftFields ?? defaultHighlights)
  const next = { ...p, draftFields: selected }
  function inspect(field: DraftSource): void {
    const target = document.querySelector<HTMLElement>(
      '.ox-highlights [data-source="' + field + '"]'
    )
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'nearest' })
  }
  return (
    <Modal title="Draft personalization" className="ox-highlights" onClose={close}>
      <p>
        {live
          ? 'Choose what to share with your drafting provider. Switch recipients to see which details match.'
          : 'Choose which details can inform new drafts. Each draft uses a selection based on the recipient and your goal.'}
      </p>
      <div className="ox-personalization-grid">
        <div className="ox-highlight-list">
          <div className="ox-source-name" data-source="name" tabIndex={-1}>
            <Glyph name="profile" size={16} />
            <span>
              <strong>Name</strong>
              <small>{p.name}</small>
            </span>
            <small className="push">{live ? 'Local signature' : 'Always included'}</small>
          </div>
          {allHighlights.map((f) => (
            <label key={f}>
              <input
                type="checkbox"
                aria-label={highlightLabels[f]}
                data-initial={initial === f ? '' : undefined}
                data-source={f}
                checked={!!p[f]?.trim() && selected.includes(f)}
                disabled={!p[f]?.trim()}
                onChange={() =>
                  setSelected(
                    selected.includes(f) ? selected.filter((v) => v !== f) : [...selected, f]
                  )
                }
              />
              <span>
                <strong>{highlightLabels[f]}</strong>
                <small>{p[f]?.trim() || 'Add this to your profile first'}</small>
              </span>
            </label>
          ))}
        </div>
        <Introduction full profile={next} inspect={inspect} />
      </div>
      <div className="ox-modal-foot">
        <Cancel>Cancel</Cancel>
        <Action kind="primary" onClick={() => save(next)}>
          Save preferences
        </Action>
      </div>
    </Modal>
  )
}

function SchoolEditor({
  initial,
  otherNames,
  save,
  close,
  adding
}: {
  initial: Education
  otherNames: string[]
  save: (s: Education) => void
  close: () => void
  adding: boolean
}): React.JSX.Element {
  const [school, edit] = useState(initial)
  const duplicate = otherNames.some((name) => name && sameSchool(name, school.school))
  return (
    <Modal
      title={adding ? 'Add a school' : 'Edit education'}
      onClose={close}
      className="ox-edit-school"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!duplicate && school.school.trim()) save({ ...school, school: school.school.trim() })
        }}
      >
        <div className="ox-profile-fields">
          <SchoolFields required value={school} onChange={edit} />
        </div>
        {duplicate && <div role="alert">That school is already in your profile.</div>}
        <div className="ox-modal-foot">
          <Cancel>Cancel</Cancel>
          <Action type="submit" kind="primary" disabled={!school.school.trim() || duplicate}>
            {adding ? 'Add school' : 'Save education'}
          </Action>
        </div>
      </form>
    </Modal>
  )
}

function Pills({ text, tone = 'gray' }: { text: string; tone?: string }): React.JSX.Element {
  return (
    <div className="ox-pills">
      {terms(text).map((v) => (
        <Badge key={v} tone={tone}>
          {v}
        </Badge>
      ))}
    </div>
  )
}

export function Profile(): React.JSX.Element {
  const { live, data, update, notify } = useWorkspace()
  const [removing, remove] = useState(false)
  const [form, setForm] = useState<ProfileData>()
  const [section, setSection] = useState<ProfileSection>()
  function startEdit(area?: ProfileSection): void {
    setSection(area)
    setForm({ ...data.profile })
  }
  function title(area: ProfileSection): React.JSX.Element {
    return (
      <div className="ox-inline">
        <h2>{sectionTitles[area]}</h2>
        <Control
          icon="profileEdit"
          size={16}
          label={'Edit ' + sectionTitles[area].toLowerCase()}
          onClick={() => startEdit(area)}
        />
      </div>
    )
  }
  const [documents, importing] = useState(false)
  const [sharing, editSharing] = useState<boolean | Highlight>(false)
  const [record, editRecord] = useState<number>()
  const p = data.profile
  const schools = [schoolOf(p), ...(p.otherSchools || [])]
  const editedSchools = form ? [form, ...(form.otherSchools || [])] : []
  const hasDuplicate =
    !section &&
    editedSchools.some((school, i) =>
      editedSchools.slice(0, i).some((other) => sameSchool(school.school, other.school))
    )
  function save(next: ProfileData, message: string, undo = false): void {
    update((prev) => ({ ...prev, profile: next }))
    notify({
      text: message,
      ...(undo ? { action: 'Undo', run: () => update((prev) => ({ ...prev, profile: p })) } : {})
    })
    setForm(undefined)
    editSharing(false)
    editRecord(undefined)
    importing(false)
  }
  function submit(e: FormEvent): void {
    e.preventDefault()
    if (!form?.name.trim() || hasDuplicate) return
    save(
      { ...tidyExperience(form), name: form.name.trim(), school: form.school.trim() },
      'Profile saved'
    )
  }
  function saveSchool(s: Education): void {
    if (record === 0) save(withPrimary(p, s), 'Education saved')
    else if (record !== undefined) {
      const others = [...(p.otherSchools || [])]
      others[record - 1] = s
      save({ ...p, otherSchools: others }, 'Education saved')
    }
  }
  return (
    <main className="ox-page ox-profile-page">
      <div className="ox-page-title">
        <h1>Your profile</h1>
        <Action className="push" icon="upload" onClick={() => importing(true)}>
          Import documents
        </Action>
        <Action icon="edit" kind="primary" onClick={() => startEdit()}>
          Edit profile
        </Action>
      </div>
      <div className="ox-portrait">
        <Avatar name={p.name} large />
        <div>
          <h2>{p.name}</h2>
          <p>{[p.school, p.level].filter(Boolean).join(' · ')}</p>
        </div>
      </div>
      {live && p.resume && (
        <div className="ox-live-card ox-saved-file">
          <div>
            <strong>Saved résumé</strong>
            <small>{p.resume.name}</small>
          </div>
          <Action size="small" onClick={() => remove(true)}>
            Remove
          </Action>
        </div>
      )}
      {p.resume && removing && (
        <Modal title="Remove saved résumé?" onClose={() => remove(false)}>
          <p>
            {p.resume.name} will no longer appear in the attachment picker. Your profile details and
            existing draft attachments will stay in place.
          </p>
          <div className="ox-modal-foot">
            <Cancel>Keep résumé</Cancel>
            <Action
              kind="danger"
              onClick={() => {
                remove(false)
                save({ ...p, resume: undefined }, 'Résumé removed', false)
              }}
            >
              Remove résumé
            </Action>
          </div>
        </Modal>
      )}
      <div className="ox-profile-columns">
        <div>
          <section>
            <div className="ox-inline">
              <h2>Education</h2>
              <button className="ox-link" onClick={() => editRecord(p.school ? schools.length : 0)}>
                <Glyph name="plus" size={16} />
                Add school
              </button>
            </div>
            {schools.map((s, i) => {
              if (!s.school)
                return i === 0 ? <p key={i}>Add a school or import your transcript.</p> : null
              const sources = uniqueTerms(Object.values(s.origins ?? {}))
              const privateDetails = [gradeSummary(s), rankSummary(s)].filter(Boolean)
              return (
                <div className="ox-school-record" key={i}>
                  <span className="ox-school-symbol">
                    <Glyph name={i === 0 ? 'school' : 'cap'} size={21} />
                  </span>
                  <div>
                    <div className="ox-school-heading">
                      <strong>{s.school}</strong>
                      {!i && <Badge tone="blue">Primary</Badge>}
                    </div>
                    <small>{schoolDescription(s)}</small>
                    {s.courses && <Pills text={s.courses} />}
                    {s.awards && <p>{s.awards}</p>}
                    {!!privateDetails.length && (
                      <Disclosure icon="lock" title="Academic record" detail="Private to you">
                        <p>{privateDetails.join(' · ')}</p>
                      </Disclosure>
                    )}
                    {!!sources.length && (
                      <small className="ox-school-source">
                        <Glyph name="file" size={14} />
                        {sources.join(' · ')}
                      </small>
                    )}
                    {i > 0 && (
                      <button
                        className="ox-link"
                        onClick={() => save(makePrimary(p, i - 1), s.school + ' is primary', true)}
                      >
                        Make primary
                      </button>
                    )}
                  </div>
                  <div className="ox-school-actions">
                    <Control
                      label={'Edit ' + s.school}
                      icon="edit"
                      size={16}
                      onClick={() => editRecord(i)}
                    />
                    {i > 0 && (
                      <Control
                        label={'Remove ' + s.school}
                        icon="trash"
                        size={16}
                        onClick={() =>
                          save(
                            { ...p, otherSchools: p.otherSchools?.filter((_, n) => n !== i - 1) },
                            'School removed',
                            true
                          )
                        }
                      />
                    )}
                  </div>
                </div>
              )
            })}
          </section>
          <section>
            {title('skills')}
            {p.interests ? (
              <Pills text={p.interests} tone="blue" />
            ) : (
              <p>Add interests to start new searches faster.</p>
            )}
            {p.skills && <Pills text={p.skills} />}
          </section>
          <section>
            {title('projects')}
            <ExperienceList profile={p} />
          </section>
        </div>
        <aside>
          <section className="ox-personalize">
            <div className="ox-inline">
              <span className="ox-profile-spark">
                <Glyph name="wand" size={19} />
              </span>
              <h2>Draft personalization</h2>
              <Control
                icon="sliders"
                className="push"
                label="Choose draft details"
                onClick={() => editSharing(true)}
              />
            </div>
            <p>
              {selectedHighlights(p)
                .map((f) => highlightLabels[f])
                .join(' · ') || 'Name and signature only'}
            </p>
            <Introduction
              profile={p}
              inspect={(field) => {
                if (field === 'name') startEdit()
                else editSharing(field)
              }}
            />
            <button className="ox-link" onClick={() => editSharing(true)}>
              Customize drafts
            </button>
          </section>
          <section>
            {title('signature')}
            <p className="ox-lines">{p.signature || p.name}</p>
          </section>
        </aside>
      </div>
      {form && (
        <Modal
          title={section ? sectionTitles[section] : 'Edit profile'}
          className={
            section === 'projects'
              ? 'ox-edit-profile ox-edit-experience'
              : section
                ? 'ox-edit-section'
                : 'ox-edit-profile'
          }
          onClose={() => setForm(undefined)}
        >
          <form onSubmit={submit}>
            <ProfileFields value={form} onChange={setForm} section={section} full />
            {hasDuplicate && <div role="alert">That school is already in your profile.</div>}
            <div className="ox-modal-foot">
              <Cancel>Cancel</Cancel>
              <Action type="submit" kind="primary" disabled={!form.name.trim() || hasDuplicate}>
                {section ? 'Save changes' : 'Save profile'}
              </Action>
            </div>
          </form>
        </Modal>
      )}
      {documents && (
        <DocumentImport
          value={p}
          onClose={() => importing(false)}
          apply={(next) => save(next, 'Profile updated from documents', true)}
        />
      )}
      {record !== undefined && (
        <SchoolEditor
          initial={schools[record] || { school: '', level: '' }}
          otherNames={schools.filter((_, i) => i !== record).map((s) => s.school)}
          adding={!schools[record]?.school}
          save={saveSchool}
          close={() => editRecord(undefined)}
        />
      )}
      {sharing && (
        <Highlights
          p={p}
          initial={typeof sharing === 'string' ? sharing : undefined}
          close={() => editSharing(false)}
          save={(next) => save(next, 'New draft preferences saved')}
        />
      )}
    </main>
  )
}
