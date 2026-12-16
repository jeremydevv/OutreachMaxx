import { AIConnection, MailSetup } from './LiveConnections'
import { useLayoutEffect, useRef, useState } from 'react'
import { makeCriteria, newSpace, type Criteria, type Profile } from './model'
import { SpaceForm } from './SpaceForm'
import { SkillsStep } from './SkillsStep'
import { ProfileFields } from './Profile'
import { DocumentImport } from './DocumentImport'
import { useWorkspace } from './useWorkspace'
import { Action, Brand, Cancel, Modal } from './UI'
import { Glyph, type GlyphName } from './Glyph'
import './setup.css'

const steps = [
  'AI assistance',
  'Connect email',
  'Your profile',
  'Skills and projects',
  'Create a Space'
]
const stepIcon: GlyphName[] = ['wand', 'mail', 'contactCard', 'briefcase', 'folder']

function Illustration({ step }: { step: number }): React.JSX.Element {
  return (
    <div className="ox-setup-art" data-step={step} aria-hidden="true">
      <div className="ox-orbit">
        <i />
        <i />
        <i />
      </div>
      <div className="ox-glass-object">
        <div className="ox-object-back" />
        <div className="ox-object-page">
          <span />
          <span />
          <span />
          <span />
        </div>
        <div className="ox-object-face">
          {step === 0 && <Glyph name="wand" size={50} />}
          {step === 1 && (
            <svg viewBox="0 0 150 105" width="100%" height="100%" fill="none">
              <path
                d="M1 8l68 47q6 4 12 0l68-47"
                stroke="#fff"
                strokeOpacity=".94"
                strokeWidth="2.5"
              />
              <path d="M1 9l68 47q6 4 12 0l68-47V0H1Z" fill="#fff" opacity=".16" />
              <path d="M5 98 59 50m32 0 54 48" stroke="#fff" strokeWidth="2" strokeOpacity=".55" />
            </svg>
          )}
          {step === 2 && (
            <>
              <Glyph name="profile" size={37} />
              <div>
                <i />
                <i />
                <i />
              </div>
            </>
          )}
          {step === 3 && <Glyph name="briefcase" size={48} />}
          {step === 4 && <Glyph name="radar" size={52} />}
        </div>
        <div className="ox-object-seal">
          <Glyph
            name={
              step === 0
                ? 'edit'
                : step === 1
                  ? 'check'
                  : step === 2
                    ? 'cap'
                    : step === 3
                      ? 'stack'
                      : 'upRight'
            }
            size={28}
          />
        </div>
      </div>
    </div>
  )
}

export function Setup({ exit, fresh }: { exit: () => void; fresh: boolean }): React.JSX.Element {
  const { data, update, go, notify, live } = useWorkspace()
  const [step, jump] = useState(0)
  const [profile, setProfile] = useState<Profile>(data.profile)
  const [criteria, setCriteria] = useState<Criteria>()
  const [documents, importing] = useState(false)
  const [applied, imported] = useState(false)
  const [connectingAI, waitForAI] = useState(false)
  const [leaving, leave] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    panel.current?.scrollTo(0, 0)
    panel.current?.querySelector('h1')?.focus({ preventScroll: true })
  }, [step])
  function editProfile(v: Profile): void {
    setProfile(v)
    if (criteria)
      setCriteria({
        ...criteria,
        level: criteria.level === profile.level ? v.level : criteria.level,
        topics: criteria.topics === profile.interests ? v.interests : criteria.topics
      })
  }
  function finish(criteria: Criteria): void {
    const id = crypto.randomUUID()
    update((old) => ({
      ...old,
      profile: { ...profile, name: profile.name.trim() },
      spaces: [...(fresh ? [] : old.spaces), newSpace(id, criteria)]
    }))
    exit()
    go({ page: 'Reach', space: id })
    notify({ text: 'Your Space is ready' })
  }
  function cancel(): void {
    if (step > 0 || criteria || applied || (!fresh && profile !== data.profile)) leave(true)
    else exit()
  }
  return (
    <main
      className="ox-setup"
      aria-label="Account setup"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !document.querySelector('dialog[open],.ox-popup:popover-open'))
          cancel()
      }}
    >
      <div className="ox-setup-rail">
        <Brand />
        <div className="ox-setup-progress">
          <ol aria-label="Setup progress">
            {steps.map((s, n) => (
              <li key={s} aria-current={n === step ? 'step' : undefined}>
                <button disabled={n >= step} onClick={() => jump(n)}>
                  <span>
                    <Glyph name={n < step ? 'check' : stepIcon[n]} size={18} />
                  </span>
                  {s}
                </button>
              </li>
            ))}
          </ol>
          <Illustration key={step} step={step} />
        </div>
        <button className="ox-exit-setup" onClick={cancel}>
          <Glyph name="back" size={16} />
          Exit setup
        </button>
      </div>
      <div className="ox-steps" ref={panel}>
        <div key={step} className={'ox-step step-' + step}>
          <div className="ox-step-count">
            <span>
              Step {step + 1} of {steps.length}
            </span>
            <span aria-hidden="true">
              {steps.map((s, n) => (
                <i key={s} data-active={n <= step} />
              ))}
            </span>
          </div>
          <h1 tabIndex={-1}>{steps[step]}</h1>
          {step === 0 && live && (
            <>
              <p>
                Choose a model to connect your experience with each contact’s work and personalize
                your emails.
              </p>
              <AIConnection live={live} onBusy={waitForAI} setup />
              <div className="ox-modal-foot">
                <Action
                  kind="primary"
                  tail="arrowRight"
                  disabled={connectingAI}
                  onClick={() => jump(1)}
                >
                  {live.ai.selected ? 'Continue' : 'Continue without AI'}
                </Action>
              </div>
            </>
          )}
          {step === 1 && live && (
            <MailSetup live={live} back={() => jump(0)} next={() => jump(2)} />
          )}
          {step === 2 && (
            <>
              <p>
                Start with your education and interests. You’ll review skills and projects next.
              </p>
              <button className="ox-resume-button" onClick={() => importing(true)}>
                <Glyph name={applied ? 'checkCircle' : 'file'} size={22} />
                <span>
                  <strong>
                    {applied ? 'Import another document' : 'Import résumé or transcript'}
                  </strong>
                  <small>
                    {applied
                      ? 'Details added. Check your profile below.'
                      : 'Add one or both files, then review what we found.'}
                  </small>
                </span>
                <Glyph name="upload" size={17} />
              </button>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  if (profile.name.trim()) jump(3)
                }}
              >
                <ProfileFields value={profile} onChange={editProfile} />
                <div className="ox-modal-foot">
                  <Action onClick={() => jump(1)}>Back</Action>
                  <Action
                    kind="primary"
                    tail="arrowRight"
                    disabled={!profile.name.trim()}
                    type="submit"
                  >
                    Continue
                  </Action>
                </div>
              </form>
            </>
          )}
          {step === 3 && (
            <SkillsStep
              profile={profile}
              onChange={editProfile}
              importDocument={() => importing(true)}
              back={() => jump(2)}
              next={() => jump(4)}
            />
          )}
          {documents && (
            <DocumentImport
              value={profile}
              apply={(v) => {
                editProfile(v)
                importing(false)
                imported(true)
              }}
              onClose={() => importing(false)}
            />
          )}
          {step === 4 && (
            <>
              <p>Save one search for this Space. Refine it each time you reach out.</p>
              <SpaceForm
                initial={
                  criteria ?? {
                    ...makeCriteria('Research', profile.level),
                    topics: profile.interests.trim()
                  }
                }
                profile={profile}
                fresh={fresh}
                remember={setCriteria}
                cancel={() => jump(3)}
                save={finish}
                submitLabel="Create Space"
              />
            </>
          )}
        </div>
      </div>
      {leaving && (
        <Modal title="Leave setup?" onClose={() => leave(false)}>
          <p>Changes from this setup won’t be saved. Your existing Spaces will stay as they are.</p>
          <div className="ox-modal-foot">
            <Cancel>Continue setup</Cancel>
            <Action kind="danger" onClick={exit}>
              Leave setup
            </Action>
          </div>
        </Modal>
      )}
    </main>
  )
}
