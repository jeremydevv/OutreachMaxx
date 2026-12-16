import { ExperienceEditor, type EntrySelection } from './ExperienceEditor'
import { defaultHighlights, mergeTerms } from './education'
import { experiences, hasDetails, experienceHints } from './experience'
import { fieldLimits } from './documentFacts'
import { Glyph } from './Glyph'
import type { Profile } from './model'
import { TokenField } from './TokenField'
import { skills, terms, uniqueTerms } from './tokens'
import { Action } from './UI'

interface Props {
  selection: EntrySelection
  profile: Profile
  onChange: (value: Profile) => void
  importDocument: () => void
  next: () => void
  back: () => void
}

export function SkillsStep({
  selection,
  profile,
  onChange,
  importDocument,
  next,
  back
}: Props): React.JSX.Element {
  const selected = profile.draftFields ?? defaultHighlights
  const { options, course } = experienceHints(profile)
  const tags = terms(profile.skills || '')
  const hasProjects = experiences(profile).some(hasDetails)
  const hasSkills = !!tags.length
  const source = (field: 'skills' | 'projects'): React.ReactNode => {
    const origin = profile.origins?.[field]
    return origin ? (
      <span className="ox-experience-source">
        <Glyph name="file" size={14} />
        {origin}
      </span>
    ) : null
  }
  function update(field: 'skills' | 'projects', value: string): void {
    const origins = { ...profile.origins }
    delete origins[field]
    onChange({ ...profile, [field]: value, origins })
  }
  function sharing(field: 'skills' | 'projects'): React.ReactNode {
    return (
      <label className="ox-experience-share">
        <input
          type="checkbox"
          aria-label={'Use ' + field + ' in outreach'}
          checked={selected.includes(field)}
          onChange={(e) =>
            onChange({
              ...profile,
              draftFields: e.target.checked
                ? [...selected, field]
                : selected.filter((k) => k !== field)
            })
          }
        />
        Use in emails
      </label>
    )
  }
  const projectPrompt = course
    ? 'What did you make or investigate in ' + course + '?'
    : profile.level === 'High school'
      ? 'A class project, club or volunteer experience counts.'
      : 'Include a project, placement or work experience.'
  return (
    <>
      <p>
        {hasSkills && hasProjects
          ? 'Review your experience and choose what to mention in your emails.'
          : hasSkills
            ? 'Add a project that shows how you used your skills.'
            : hasProjects
              ? 'Which tools and methods did you use on these projects?'
              : 'What can you do, and where have you put it into practice?'}
      </p>
      <div className="ox-experience">
        <section aria-labelledby="experience-skills">
          <div className="ox-experience-heading">
            <h2 id="experience-skills">Skills</h2>
            {source('skills')}
            {sharing('skills')}
          </div>
          <TokenField
            label="Skills"
            directory="skill"
            values={tags}
            onChange={(values) => update('skills', values.join(', '))}
            suggestions={uniqueTerms([...options, ...skills])}
            limit={fieldLimits.skills}
            placeholder={hasSkills ? 'Add a skill' : 'Add a tool, technique or skill'}
          />
          {!!options.length && (
            <div className="ox-course-suggestions">
              <span>From your coursework</span>
              {options.map((item) => {
                const value = mergeTerms(profile.skills || '', item)
                return (
                  <button
                    key={item}
                    type="button"
                    aria-label={'Add ' + item}
                    disabled={value.length > fieldLimits.skills}
                    onClick={() => update('skills', value)}
                  >
                    <Glyph name="plus" size={13} />
                    {item}
                  </button>
                )
              })}
            </div>
          )}
        </section>
        <section aria-labelledby="experience-projects">
          <div className="ox-experience-heading">
            <h2 id="experience-projects">Projects and experience</h2>
            {source('projects')}
            {sharing('projects')}
          </div>
          <p>
            {hasProjects ? 'Focus each entry on your contribution and its outcome.' : projectPrompt}
          </p>
          <ExperienceEditor profile={profile} onChange={onChange} selection={selection} />
        </section>
      </div>
      <div className="ox-modal-foot ox-experience-foot">
        <button className="ox-link" type="button" onClick={importDocument}>
          <Glyph name="upload" size={16} />
          Import document
        </button>
        <Action onClick={back}>Back</Action>
        <Action kind="primary" tail="arrowRight" onClick={next}>
          {hasSkills || hasProjects ? 'Continue' : 'Add later'}
        </Action>
      </div>
    </>
  )
}
