import { AIConnection, MailSetup } from './LiveConnections'
import { useLayoutEffect, useRef, useState } from 'react'
import { makeCriteria, newSpace, type Criteria, type Profile } from './model'
import { SpaceForm } from './SpaceForm'
import { SkillsStep } from './SkillsStep'
import { ProfileFields } from './Profile'
import { DocumentImport } from './DocumentImport'
import { useWorkspace } from './useWorkspace'
import { Action, Brand, Cancel, Modal } from './UI'
import { Glyph } from './Glyph'
import { SetupPreview } from './SetupPreview'
import { tidyExperience } from './experience'
import './setup.css'
import './setup-layout.css'

const steps = [
  'AI assistance',
  'Connect email',
  'Your profile',
  'Skills and projects',
  'Create a Space'
]
const labels = ['AI', 'Email', 'Profile', 'Experience', 'Space']

export function Setup({ exit, fresh }: { exit: () => void; fresh: boolean }): React.JSX.Element {
  const { data, update, go, notify, live } = useWorkspace()
  const [step, jump] = useState(0)
  const [profile, setProfile] = useState<Profile>(data.profile)
  const [criteria, setCriteria] = useState<Criteria>()
  const [activeEntry, selectEntry] = useState<string>()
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
      profile: { ...tidyExperience(profile), name: profile.name.trim() },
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
      <header className="ox-setup-header">
        <Brand />
        <ol aria-label="Setup progress">
          {steps.map((s, n) => (
            <li key={s} aria-current={n === step ? 'step' : undefined}>
              <button type="button" disabled={n >= step} onClick={() => jump(n)} aria-label={s}>
                <span>{n < step ? <Glyph name="check" size={14} /> : n + 1}</span>
                <b>{labels[n]}</b>
              </button>
            </li>
          ))}
        </ol>
        <button type="button" className="ox-exit-setup" onClick={cancel}>
          Exit setup <Glyph name="close" size={16} />
        </button>
      </header>
      <div className="ox-steps" ref={panel}>
        <div key={step} className={'ox-step step-' + step}>
          <span className="ox-sr">
            Step {step + 1} of {steps.length}
          </span>
          <h1 tabIndex={-1}>{steps[step]}</h1>
          {step === 0 && live && (
            <>
              <p>
                Choose a model to find connections between your experience and each contact’s work,
                then draft a personal email.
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
                Import your education and interests, or enter them here. You’ll review your
                experience next.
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
              selection={{ active: activeEntry, select: selectEntry }}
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
      <SetupPreview
        activeEntry={activeEntry}
        key={step}
        step={step}
        profile={profile}
        accounts={data.prefs.accounts}
        sender={data.prefs.sender}
        criteria={
          criteria ?? {
            ...makeCriteria('Research', profile.level),
            topics: profile.interests.trim()
          }
        }
      />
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
