import { useRef } from 'react'
import { defaultHighlights, mergeTerms } from './education'
import { experienceHints } from './experience'
import { fieldLimits } from './documentFacts'
import { Glyph } from './Glyph'
import type { Profile } from './model'
import { TokenField } from './TokenField'
import { skills, terms, uniqueTerms } from './tokens'
import { Action, Control } from './UI'

interface Props {
  profile: Profile
  onChange: (value: Profile) => void
  importDocument: () => void
  next: () => void
  back: () => void
}

export function SkillsStep({
  profile,
  onChange,
  importDocument,
  next,
  back
}: Props): React.JSX.Element {
  const inputs = useRef<HTMLTextAreaElement[]>([])
  const selected = profile.draftFields ?? defaultHighlights
  const { options, course } = experienceHints(profile)
  const tags = terms(profile.skills || '')
  const projects = profile.projects.split(/\r?\n/)
  const hasProjects = !!profile.projects.trim()
  const hasSkills = !!tags.length
  const remaining = fieldLimits.projects - profile.projects.length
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
  function focusRow(row: number): void {
    requestAnimationFrame(() => inputs.current[row]?.focus())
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
          {projects.map((value, i) => (
            <div key={i} className="ox-project-entry ox-field">
              <textarea
                ref={(el) => {
                  if (el) inputs.current[i] = el
                }}
                rows={projects.length === 1 ? 3 : 2}
                maxLength={Math.max(value.length, remaining + value.length)}
                aria-label={'Project ' + (i + 1)}
                placeholder="What did you do, how did you do it, and what changed?"
                value={value}
                onChange={(e) => {
                  const updated = projects.slice()
                  updated[i] = e.target.value.replace(/[\r\n]+/g, ' ')
                  update('projects', updated.join('\n'))
                }}
              />
              {projects.length > 1 && (
                <Control
                  icon="close"
                  label={'Remove project ' + (i + 1)}
                  onClick={() => {
                    update('projects', projects.filter((_, n) => n !== i).join('\n'))
                    focusRow(Math.min(i, projects.length - 2))
                  }}
                />
              )}
            </div>
          ))}
          <div className="ox-experience-tools">
            <button
              type="button"
              className="ox-link"
              disabled={remaining < 2 || !projects.every((v) => v.trim())}
              onClick={() => {
                update('projects', [...projects, ''].join('\n'))
                focusRow(projects.length)
              }}
            >
              <Glyph name="plus" size={16} /> Add another project
            </button>
            <span>{remaining} characters left</span>
          </div>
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
