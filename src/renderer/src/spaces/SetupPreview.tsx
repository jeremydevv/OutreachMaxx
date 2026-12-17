import { Glyph } from './Glyph'
import {
  address,
  count,
  initials,
  service,
  type AccountId,
  type Criteria,
  type Profile
} from './model'
import { modelName } from './modelLabels'
import { ProviderMark } from './Settings'
import { SpaceGlyph } from './SpaceIcon'
import { experiences, hasDetails } from './experience'
import { terms } from './tokens'
import { useWorkspace } from './useWorkspace'

// Each step gets its own field of fine lines, behind the live content.
function Field({ step }: { step: number }): React.JSX.Element {
  return (
    <svg
      className="ox-setup-field"
      viewBox="0 0 900 950"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
      stroke="currentColor"
    >
      {step === 0 &&
        Array.from({ length: 52 }, (_, i) => (
          <path
            key={i}
            strokeDasharray="0.1 7"
            strokeLinecap="round"
            strokeWidth={1.65}
            d={`M-80 ${310 + i * 6} C 226 ${-95 + i * 13}, 508 ${980 - i * 13}, 980 ${400 + i * 5}`}
          />
        ))}
      {step === 1 &&
        Array.from({ length: 16 }, (_, i) => (
          <g key={i} strokeWidth={1.15}>
            <path
              d={`M-20 ${138 + i * 12} H82 Q${155 + i * 5} ${138 + i * 12},${242 + i * 5} ${346 + i * 6} T 518 483`}
            />
            <path
              d={`M918 ${797 - i * 12} H818 Q${745 - i * 5} ${797 - i * 12},${658 - i * 5} ${589 - i * 6} T 382 452`}
            />
          </g>
        ))}
      {step === 2 && (
        <g transform="rotate(-14 450 475)">
          {Array.from({ length: 19 }, (_, i) => (
            <rect
              key={i}
              x={252 - i * 23}
              y={273 - i * 17}
              width={396 + i * 46}
              height={404 + i * 34}
              rx={40 + i * 13}
              strokeWidth={1.2}
              strokeDasharray={i % 3 === 0 ? '2 7' : undefined}
            />
          ))}
        </g>
      )}
      {step === 3 &&
        Array.from({ length: 42 }, (_, i) => (
          <ellipse
            key={i}
            cx="450"
            cy="475"
            rx={469 - i * 4}
            ry={124 + i * 2}
            transform={`rotate(${i * 2 - 51} 450 475)`}
            strokeWidth="1.25"
            strokeDasharray={i % 3 === 0 ? '2 5' : undefined}
          />
        ))}
      {step === 4 &&
        Array.from({ length: 18 }, (_, i) => (
          <circle
            key={i}
            cx="450"
            cy="475"
            r={126 + i * 22}
            strokeDasharray={i % 3 === 0 ? '1 7' : undefined}
            strokeWidth={i % 3 === 0 ? 2.2 : 1}
          />
        ))}
    </svg>
  )
}

function Tags({ value }: { value: string }): React.JSX.Element | null {
  const tags = terms(value)
  if (!tags.length) return null
  return (
    <div className="ox-setup-live-tags">
      {tags.slice(0, 5).map((t) => (
        <span key={t}>{t}</span>
      ))}
      {tags.length > 5 && <span>+{tags.length - 5}</span>}
    </div>
  )
}

function Sender({
  accounts,
  sender
}: {
  accounts: AccountId[]
  sender: AccountId
}): React.JSX.Element {
  return (
    <div className="ox-setup-mail-object">
      <div className="ox-setup-letter">
        <div className="ox-setup-mail-icons">
          {(accounts.length
            ? [...new Set(accounts.map(service))]
            : (['Gmail', 'Outlook'] as AccountId[])
          ).map((a) => (
            <ProviderMark key={a} provider={a} />
          ))}
        </div>
        <strong>{accounts.length ? address(sender) || service(sender) : 'Your inbox'}</strong>
        <small>{accounts.length ? 'Default sending address' : 'Gmail and Outlook'}</small>
      </div>
      <svg viewBox="0 0 400 238" className="ox-setup-envelope" fill="none">
        <defs>
          <linearGradient id="flap" x2=".3" y2="1">
            <stop stopColor="#79b2ff" />
            <stop offset="1" stopColor="#2462e9" />
          </linearGradient>
          <linearGradient id="front" x1=".6" y1="0" x2=".4" y2="1">
            <stop stopColor="#80b5ff" />
            <stop offset="1" stopColor="#3469ed" />
          </linearGradient>
        </defs>
        <path d="M0 0 200 138 400 0V204Q400 238 366 238H34Q0 238 0 204Z" fill="url(#flap)" />
        <path
          d="M4 220 172 105Q200 86 228 105L396 220Q388 238 366 238H34Q12 238 4 220Z"
          fill="url(#front)"
          stroke="#ffffff66"
          strokeWidth="1.5"
        />
      </svg>
      <div className="ox-setup-stamp">
        <Glyph name={accounts.length ? 'check' : 'mail'} size={32} />
      </div>
    </div>
  )
}

interface Props {
  activeEntry?: string
  step: number
  profile: Profile
  criteria: Criteria
  accounts: AccountId[]
  sender: AccountId
}

export function SetupPreview({
  activeEntry,
  step,
  profile,
  criteria,
  accounts,
  sender
}: Props): React.JSX.Element {
  const { live } = useWorkspace()
  const entries = step === 3 ? experiences(profile) : []
  const projectList = entries.filter(hasDetails)
  const entry = entries.find((row) => row.id === activeEntry) ?? entries[0]
  const selected = live?.ai.selected
  return (
    <aside className="ox-setup-preview-field" data-step={step} aria-hidden="true">
      <Field step={step} />
      <div className="ox-setup-preview-content">
        {step === 0 && (
          <div className="ox-setup-draft-diagram">
            <div className="ox-setup-sources">
              <div>
                <Glyph name="contactCard" size={22} />
                Your profile
              </div>
              <div>
                <Glyph name="book" size={22} />
                Contact’s work
              </div>
            </div>
            <svg viewBox="0 0 450 82" fill="none">
              <path
                d="M105 0V13 Q105 36 130 36H200 Q225 36 225 64 V82 M345 0V13 Q345 36 320 36H250 Q225 36 225 64"
                stroke="currentColor"
                strokeWidth="1.6"
              />
              <circle cx="225" cy="64" r="5" fill="currentColor" />
            </svg>
            <article className="ox-setup-paper">
              <div className="ox-setup-diagram-title">
                <span>
                  <Glyph name="edit" size={21} />
                </span>
                Personalized email
              </div>
              <div className="ox-setup-lines-art">
                <i />
                <i />
                <i />
              </div>
              <div className="ox-setup-paper-foot">
                <Glyph name={selected ? 'stack' : 'checkCircle'} size={19} />
                {selected && live ? modelName(live.ai) : 'You review before sending'}
              </div>
            </article>
          </div>
        )}
        {step === 1 && <Sender accounts={accounts} sender={sender} />}
        {step === 2 && (
          <div className="ox-setup-paper-stack">
            <article className="ox-setup-paper">
              <div className="ox-setup-monogram">
                {profile.name.trim() ? initials(profile.name) : <Glyph name="profile" size={28} />}
              </div>
              <strong>{profile.name.trim() || 'Your profile'}</strong>
              <small>
                {[profile.school, profile.program || profile.level].filter(Boolean).join(' · ')}
              </small>
              {profile.interests ? (
                <Tags value={profile.interests} />
              ) : (
                <div className="ox-setup-lines-art">
                  <i />
                  <i />
                </div>
              )}
            </article>
          </div>
        )}
        {step === 3 && (
          <article className="ox-setup-paper">
            <div className="ox-setup-paper-caption">
              <Glyph name="briefcase" size={21} />
              {projectList.length ? count(projectList.length, 'entry', 'entries') : 'Experience'}
            </div>
            <strong>{entry?.title || entry?.role || profile.name || 'Skills and projects'}</strong>
            {entry && (
              <small>
                {[
                  entry.role !== entry.title && entry.title ? entry.role : '',
                  entry.organization,
                  [entry.start, entry.current ? 'Present' : entry.end].filter(Boolean).join(' – ')
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            )}
            {entry?.description ? (
              <p>{entry.description}</p>
            ) : (
              <div className="ox-setup-lines-art">
                <i />
                <i />
              </div>
            )}
            <Tags value={[entry?.skills, profile.skills].filter(Boolean).join(', ')} />
          </article>
        )}
        {step === 4 && (
          <div className="ox-setup-space-object" data-goal={criteria.goal}>
            <article className="ox-setup-paper">
              <SpaceGlyph space={criteria} />
              <strong>{criteria.name.trim() || criteria.goal}</strong>
              <small>{[criteria.role, criteria.location].filter(Boolean).join(' · ')}</small>
              <Tags value={criteria.topics} />
            </article>
          </div>
        )}
      </div>
    </aside>
  )
}
