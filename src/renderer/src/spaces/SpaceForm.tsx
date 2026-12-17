import { IdentificationBadgeIcon, MicroscopeIcon, BuildingsIcon } from '@phosphor-icons/react'
import { useState } from 'react'
import { Action, Modal } from './UI'
import { SpaceIconPicker } from './SpaceIcon'
import { Choice, Disclosure } from './Controls'
import { TokenField } from './TokenField'
import { terms, interests, uniqueTerms } from './tokens'
import { Glyph } from './Glyph'
import {
  goals,
  levels,
  makeCriteria,
  newSpace,
  roles,
  sources,
  type Criteria,
  type Space,
  type Goal,
  type Profile
} from './model'
import { useWorkspace } from './useWorkspace'
import './space-form.css'

function Folder({ goal }: { goal: Goal }): React.JSX.Element {
  const Mark = {
    Research: MicroscopeIcon,
    Internship: IdentificationBadgeIcon,
    Job: BuildingsIcon
  }[goal]
  return (
    <svg viewBox="0 0 56 52" className="ox-folder-art" aria-hidden="true" data-goal={goal}>
      <path
        fill="currentColor"
        d="M4 12a5 5 0 0 1 5-5h11c3 0 4 5 7 5h19a5 5 0 0 1 5 5v21a6 6 0 0 1-6 6H10a6 6 0 0 1-6-6Z"
      />
      <g className="ox-paper-back">
        <rect x="9" y="15" width="37" height="24" rx="3" fill="#fff" transform="rotate(-6 27 28)" />
        <rect
          x="10"
          y="16"
          width="38"
          height="24"
          rx="3"
          fill="#fff"
          stroke="currentColor"
          strokeOpacity=".22"
        />
      </g>
      <g className="ox-folder-face">
        <rect x="3" y="19" width="50" height="27" rx="5.5" fill="white" />
        <rect
          x="3"
          y="19"
          width="50"
          height="27"
          rx="5.5"
          fill="currentColor"
          fillOpacity=".17"
          stroke="currentColor"
          strokeOpacity=".28"
        />
        <g transform="translate(17 21.5)">
          <Mark weight="bold" size={22} />
        </g>
      </g>
    </svg>
  )
}

interface FormProps {
  initial: Criteria
  editing?: string
  fresh?: boolean
  cancel: () => void
  save: (criteria: Criteria) => void
  remember?: (v: Criteria) => void
  submitLabel: string
  profile?: Profile
}
export function SpaceForm({
  initial,
  editing,
  fresh,
  cancel,
  save,
  submitLabel,
  remember,
  profile
}: FormProps): React.JSX.Element {
  const { data } = useWorkspace()
  const owner = profile ?? data.profile
  const [form, write] = useState<Criteria>(() => {
    const { name, goal, level, location, source, role, topics, icon } = initial
    return { name, goal, level, location, source, role, topics, icon }
  })
  const [error, setError] = useState('')
  const research = form.goal === 'Research'
  const fieldName = research ? 'Research topics' : 'Fields of interest'
  const topics = terms(form.topics)
  const prefs = terms(owner.interests)
  const suggested = [...prefs, ...terms(owner.skills || '')]
  function set(patch: Partial<Criteria>): void {
    const next = { ...form, ...patch }
    write(next)
    remember?.(next)
    setError('')
  }
  function changeGoal(goal: Goal): void {
    if (goal === form.goal) return
    set({
      goal,
      role: roles[goal][0],
      source: sources[goal][0]
    })
  }
  const nameTaken = (name: string): boolean =>
    !fresh &&
    data.spaces.some((s) => s.name.toLowerCase() === name.trim().toLowerCase() && s.id !== editing)
  return (
    <form
      className="ox-space-form"
      onSubmit={(e) => {
        e.preventDefault()
        const next = {
          ...form,
          name: form.name.trim(),
          topics: form.topics.trim(),
          location: form.location.trim()
        }
        if (!next.name || !next.topics || !next.role || !next.location) {
          setError(
            !next.name
              ? 'Give this Space a name.'
              : !next.topics
                ? 'Add a topic or field of interest.'
                : !next.role
                  ? 'Add at least one role.'
                  : 'Add a location.'
          )
          e.currentTarget
            .querySelector<HTMLInputElement>(
              !next.name
                ? 'input[name=spaceName]'
                : !next.topics
                  ? '.ox-token-editor.is-field input'
                  : !next.role
                    ? '[aria-label="Who to contact"]'
                    : '[aria-label="Location"]'
            )
            ?.focus()
          return
        }
        if (nameTaken(next.name)) {
          setError('A Space already has that name. Choose another name.')
          e.currentTarget.querySelector<HTMLInputElement>('input[name=spaceName]')?.select()
          return
        }
        save(next)
      }}
    >
      <div className="ox-goals" role="group" aria-label="Goal">
        {goals.map((goal) => (
          <button
            type="button"
            key={goal}
            aria-pressed={goal === form.goal}
            onClick={() => changeGoal(goal)}
          >
            <Folder goal={goal} />
            <span>{goal}</span>
            <span className="ox-choice-tick">
              {goal === form.goal && <Glyph name="check" size={13} />}
            </span>
          </button>
        ))}
      </div>
      <div className="ox-field">
        <label htmlFor="space-name">Space name</label>
        <div className="ox-name-with-icon">
          <SpaceIconPicker value={form} change={(icon) => set({ icon })} />
          <input
            name="spaceName"
            data-initial=""
            id="space-name"
            value={form.name}
            required
            maxLength={70}
            placeholder="Name your Space"
            autoComplete="off"
            onChange={(e) => set({ name: e.target.value })}
            aria-invalid={error.startsWith('A Space') || undefined}
            aria-describedby={error ? 'space-error' : undefined}
          />
        </div>
      </div>
      <div className="ox-field">
        <div className="ox-inline">
          <span>{fieldName}</span>
          {topics.length > 0 ? (
            <button
              type="button"
              className="ox-link ox-suggest"
              onClick={() => set({ topics: '' })}
            >
              Clear
            </button>
          ) : (
            !!prefs.length && (
              <button
                type="button"
                className="ox-link ox-suggest"
                onClick={() => set({ topics: prefs.join(', ') })}
              >
                <Glyph name="profile" size={14} />
                Use profile interests
              </button>
            )
          )}
        </div>
        <TokenField
          label={fieldName}
          directory="topic"
          values={topics}
          limit={320}
          placeholder={
            research ? 'Sleep, memory, adolescent development' : 'Data science, machine learning'
          }
          suggestions={uniqueTerms([...suggested, ...interests]).map((v) => ({
            value: v,
            note: suggested.includes(v) ? 'Profile' : undefined
          }))}
          invalid={error.startsWith('Add a topic')}
          onChange={(items) => set({ topics: items.join(', ') })}
        />
      </div>
      <div className="ox-pair">
        <div className="ox-field">
          Who to contact
          <TokenField
            label="Who to contact"
            directory="role"
            placeholder="Add a role"
            values={terms(form.role)}
            limit={450}
            suggestions={roles[form.goal]}
            onChange={(v) => set({ role: v.join(', ') })}
          />
        </div>
        <div className="ox-field">
          Location
          <TokenField
            label="Location"
            directory="location"
            placeholder="City, state or country"
            limit={450}
            values={terms(form.location)}
            suggestions={[
              'United States',
              'Canada',
              'Remote',
              'Australia',
              'India',
              'Germany',
              'United Kingdom'
            ]}
            onChange={(v) => set({ location: v.join(', ') })}
          />
        </div>
      </div>
      <Disclosure
        title="Search details"
        icon="sliders"
        detail={[form.source, form.level].join(' · ')}
        initial={!!editing}
      >
        <div className="ox-pair">
          <div className="ox-field">
            Source
            <Choice
              value={form.source}
              label="Source"
              options={sources[form.goal]}
              onChange={(source) => set({ source })}
            />
          </div>
          <div className="ox-field">
            Your level
            <Choice
              value={form.level}
              label="Your level"
              options={levels}
              onChange={(level) => set({ level })}
            />
          </div>
        </div>
      </Disclosure>
      {error && (
        <div role="alert" id="space-error">
          {error}
        </div>
      )}
      <div className="ox-modal-foot">
        <Action type="button" onClick={cancel}>
          {remember ? 'Back' : 'Cancel'}
        </Action>
        <Action type="submit" kind="primary" tail="arrowRight">
          {submitLabel}
        </Action>
      </div>
    </form>
  )
}

export function SpaceDrawer({
  space,
  close
}: {
  space: Space
  close: () => void
}): React.JSX.Element {
  const { update, notify } = useWorkspace()
  return (
    <Modal title="Edit Space" className="ox-space-drawer" onClose={close}>
      <SpaceForm
        initial={space}
        editing={space.id}
        cancel={close}
        submitLabel="Save changes"
        save={(criteria) => {
          update((old) => ({
            ...old,
            spaces: old.spaces.map((s) => (s.id === space.id ? { ...s, ...criteria } : s))
          }))
          close()
          notify({ text: 'Space updated' })
        }}
      />
    </Modal>
  )
}

export function CreateSpace(): React.JSX.Element {
  const { data, go, update, notify } = useWorkspace()
  return (
    <main className="ox-page ox-create">
      <div className="ox-page-title">
        <h1>New Space</h1>
      </div>
      <p>Set the search once. Each batch starts here and skips previous results.</p>
      <SpaceForm
        initial={makeCriteria('Research', data.profile.level)}
        cancel={() => go('Home')}
        save={(criteria) => {
          const id = crypto.randomUUID()
          update((old) => ({
            ...old,
            spaces: [...old.spaces, newSpace(id, criteria)]
          }))
          go({ page: 'Reach', space: id })
          notify({ text: 'Space created' })
        }}
        submitLabel="Create Space"
      />
    </main>
  )
}
