import { useRef, useState } from 'react'
import type { Profile } from './model'
import {
  blankExperience,
  experiences,
  hasDetails,
  withExperience,
  type Experience
} from './experience'
import { SuggestInput, TokenField } from './TokenField'
import { skills, terms, uniqueTerms } from './tokens'
import { Control } from './UI'
import { Glyph } from './Glyph'
import './experience.css'

function details(row: Experience): string {
  const dates = [row.start, row.current ? 'Present' : row.end].filter(Boolean).join(' – ')
  return [row.role, row.organization, dates].filter(Boolean).join(' · ')
}
function title(row: Experience): string {
  return row.title || row.role || row.organization || row.description || 'Untitled entry'
}

export function ExperienceList({ profile }: { profile: Profile }): React.JSX.Element {
  const rows = experiences(profile).filter(hasDetails)
  if (!rows.length) return <p>No projects added</p>
  return (
    <div className="ox-cv-list">
      {rows.map((row) => (
        <article key={row.id}>
          {row.title && <h4>{row.title}</h4>}
          {details(row) && <small>{details(row)}</small>}
          {row.description && <p className="ox-lines">{row.description}</p>}
          {!!row.skills && (
            <div className="ox-cv-skills">
              {terms(row.skills).map((v) => (
                <span key={v}>{v}</span>
              ))}
            </div>
          )}
        </article>
      ))}
    </div>
  )
}

export interface EntrySelection {
  active?: string
  select: (id?: string) => void
}

export function ExperienceEditor({
  profile,
  onChange,
  selection
}: {
  profile: Profile
  onChange: (v: Profile) => void
  selection?: EntrySelection
}): React.JSX.Element {
  const rows = experiences(profile)
  const [blank, resetBlank] = useState(() => blankExperience('initial'))
  const [local, setLocal] = useState<string>()
  const { active, select } = selection ?? { active: local, select: setLocal }
  const [removed, undo] = useState<{ row: Experience; index: number }>()
  const editor = useRef<HTMLDivElement>(null)
  if (!rows.length) rows.push(blank)
  const current = rows.find((row) => row.id === active) ?? rows[0]
  const year = new Date().getFullYear()
  const years = Array.from({ length: 60 }, (_, i) => String(year - i))
  function change(patch: Partial<Experience>): void {
    onChange(
      withExperience(
        profile,
        rows.map((row) => (row.id === current.id ? { ...row, ...patch } : row))
      )
    )
  }
  function open(row: Experience): void {
    select(row.id)
    requestAnimationFrame(() => {
      const target = editor.current?.querySelector<HTMLInputElement>(
        '[aria-label="Project or position"]'
      )
      target?.focus({ preventScroll: true })
      editor.current?.scrollIntoView({ block: 'nearest' })
    })
  }
  function add(): void {
    const empty = rows.find((row) => !hasDetails(row))
    if (empty) {
      open(empty)
      return
    }
    const next = blankExperience(crypto.randomUUID())
    onChange(withExperience(profile, [...rows, next]))
    open(next)
  }
  function remove(row: Experience, index: number): void {
    const rest = rows.filter((item) => item !== row)
    if (hasDetails(row)) undo({ row, index })
    if (!rest.length) resetBlank(blankExperience(crypto.randomUUID()))
    onChange(withExperience(profile, rest))
    if (current === row) select(rest[Math.min(index, rest.length - 1)]?.id)
  }
  return (
    <div className="ox-cv">
      {rows.length > 1 && (
        <div className="ox-cv-tabs" aria-label="Entries">
          {rows.map((row, index) => (
            <button
              type="button"
              key={row.id}
              aria-pressed={row === current}
              aria-label={'Edit entry ' + (index + 1) + ' · ' + title(row)}
              onClick={() => open(row)}
            >
              <span>{index + 1}</span>
              <strong>{title(row)}</strong>
            </button>
          ))}
        </div>
      )}
      <div className="ox-cv-form" key={current.id} ref={editor}>
        <div className="ox-cv-title">
          <label className="ox-field">
            Project or position
            <input
              aria-label="Project or position"
              maxLength={140}
              value={current.title}
              placeholder="Project name or job title"
              onChange={(e) => change({ title: e.target.value })}
            />
          </label>
          {(rows.length > 1 || hasDetails(current)) && (
            <Control
              label="Remove entry"
              icon="trash"
              onClick={() => remove(current, rows.indexOf(current))}
            />
          )}
        </div>
        <div className="ox-cv-pair">
          <div className="ox-field">
            Organization
            <SuggestInput
              label="Organization"
              placeholder="School, lab or company"
              directory="school"
              limit={160}
              value={current.organization}
              onChange={(organization) => change({ organization })}
            />
          </div>
          <div className="ox-field">
            Your role
            <SuggestInput
              label="Your role"
              placeholder="What was your role?"
              directory="role"
              suggestions={[
                'Research assistant',
                'Team lead',
                'Intern',
                'Volunteer',
                'Independent researcher'
              ]}
              limit={120}
              value={current.role}
              onChange={(role) => change({ role })}
            />
          </div>
        </div>
        <div className="ox-cv-dates">
          <div className="ox-field">
            Start
            <SuggestInput
              label="Start date"
              placeholder="Month or year"
              limit={24}
              suggestions={years}
              value={current.start}
              onChange={(start) => change({ start })}
            />
          </div>
          <div className="ox-field">
            End
            {current.current ? (
              <input aria-label="End date" disabled value="Present" />
            ) : (
              <SuggestInput
                label="End date"
                placeholder="Month or year"
                limit={24}
                suggestions={[String(year + 1), ...years]}
                value={current.end}
                onChange={(end) => change({ end })}
              />
            )}
          </div>
          <label>
            <input
              type="checkbox"
              checked={current.current}
              onChange={(e) => change({ current: e.target.checked })}
            />
            Ongoing
          </label>
        </div>
        <label className="ox-field">
          What you did
          <textarea
            rows={3}
            aria-label="What you did"
            maxLength={Math.max(current.description.length, 700)}
            value={current.description}
            placeholder="Describe your contribution and the result."
            onChange={(e) => change({ description: e.target.value })}
          />
        </label>
        <div className="ox-field">
          Skills used
          <TokenField
            label="Skills used"
            placeholder="Add tools or methods"
            directory="skill"
            suggestions={uniqueTerms([...terms(profile.skills || ''), ...skills])}
            values={terms(current.skills)}
            limit={320}
            onChange={(items) => change({ skills: items.join(', ') })}
          />
        </div>
      </div>
      <div className="ox-cv-tools">
        <button className="ox-link" type="button" onClick={add} disabled={!hasDetails(current)}>
          <Glyph name="plus" size={16} />
          Add another entry
        </button>
        {removed && (
          <span role="status">
            Entry removed{' '}
            <button
              type="button"
              className="ox-link"
              onClick={() => {
                const next = rows.filter(hasDetails)
                next.splice(removed.index, 0, removed.row)
                onChange(withExperience(profile, next))
                undo(undefined)
                open(removed.row)
              }}
            >
              Undo
            </button>
          </span>
        )}
      </div>
    </div>
  )
}
