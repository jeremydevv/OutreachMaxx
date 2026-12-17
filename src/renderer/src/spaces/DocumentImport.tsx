import { useLayoutEffect, useRef, useState } from 'react'
import { Choice, Disclosure } from './Controls'
import { Action, Cancel, Control, Modal } from './UI'
import { Glyph } from './Glyph'
import { academicFields, defaultHighlights, type ImportField } from './education'
import {
  recordsForReview,
  fieldLimits,
  groupedFields,
  applyFindings,
  destinationFor,
  fieldLabels,
  reviewFindings,
  type DocumentFacts
} from './documentFacts'
import { acceptedDocuments, readLocalDocument } from './localDocuments'
import { count, levels, type Profile } from './model'
import './documents.css'

interface Source {
  name: string
  file?: File
  doc?: DocumentFacts
  problem?: string
}
interface ReviewState {
  doc: DocumentFacts
  overrides: Partial<Record<ImportField, boolean>>
  to: string
  // An upstream edit can change the destination of later school records.
  target?: string
}
interface Props {
  value: Profile
  apply: (next: Profile) => void
  onClose: () => void
}
export function DocumentImport({ value, apply, onClose }: Props): React.JSX.Element {
  const picker = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [drag, setDrag] = useState(false)
  const [issue, setIssue] = useState('')
  const [queue, setQueue] = useState<Source[]>([])
  const [index, step] = useState(0)
  const [staged, setStaged] = useState<{ profile: Profile; changes: number }[]>([])
  const [reviews, remember] = useState<Record<number, ReviewState>>({})
  const prior = staged.slice(0, index).reduce((sum, s) => sum + s.changes, 0)
  const heading = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [index, queue])
  const current = queue[index]
  const last = index === queue.length - 1
  const profile = staged[index - 1]?.profile ?? value
  function back(): void {
    if (index === 0) {
      setQueue([])
      setStaged([])
      remember({})
    } else step(index - 1)
  }
  function advance(next: Profile, changes?: number): void {
    if (changes !== undefined && current.file && current.doc?.kind === 'Résumé')
      next = { ...next, resume: current.file }
    if (last) {
      if (next !== value) apply(next)
      else onClose()
    } else {
      setStaged([...staged.slice(0, index), { profile: next, changes: changes || 0 }])
      step(index + 1)
    }
  }
  async function read(files: File[]): Promise<void> {
    setDrag(false)
    if (!files.length || busy) return
    if (files.length > 5 || files.reduce((sum, f) => sum + f.size, 0) > 20 * 1024 * 1024) {
      setIssue('Choose up to five files totaling 20 MB or less.')
      return
    }
    setIssue('')
    setBusy(true)
    const sources: Source[] = []
    for (const file of files) {
      try {
        const records = recordsForReview(await readLocalDocument(file))
        for (const doc of records) sources.push({ name: file.name, doc, file })
      } catch (error) {
        sources.push({
          name: file.name,
          problem: error instanceof Error ? error.message : 'Couldn’t read this file.'
        })
      }
    }
    setBusy(false)
    if (sources.length === 1 && sources[0].problem) setIssue(sources[0].problem)
    else setQueue(sources)
  }
  return (
    <Modal
      title={
        current ? 'Review ' + (current.doc?.kind.toLowerCase() || 'document') : 'Import documents'
      }
      className={'ox-documents' + (current ? ' is-review' : '')}
      onClose={onClose}
    >
      {!current ? (
        <>
          <p>Choose which details to add from your résumé or transcript.</p>
          <input
            ref={picker}
            type="file"
            accept={acceptedDocuments}
            multiple
            hidden
            aria-label="Choose documents"
            onChange={(e) => {
              void read(Array.from(e.target.files || []))
              e.target.value = ''
            }}
          />
          <button
            type="button"
            className="ox-drop"
            data-drag={drag}
            disabled={busy}
            onDragOver={(e) => {
              e.preventDefault()
              setDrag(true)
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false)
            }}
            onDrop={(e) => {
              e.preventDefault()
              void read(Array.from(e.dataTransfer.files))
            }}
            onClick={() => picker.current?.click()}
          >
            <span className="ox-file-mark" aria-hidden="true">
              {busy ? <span className="ox-busy" /> : <Glyph name="upload" size={24} />}
            </span>
            <strong>
              {busy ? 'Reading files…' : drag ? 'Drop to review' : 'Choose files or drop them here'}
            </strong>
            <small>PDF, DOCX, TXT or MD · 10 MB per file</small>
          </button>
          {issue && <div role="alert">{issue}</div>}
        </>
      ) : (
        <>
          <div ref={heading} tabIndex={-1} className="ox-doc-focus" aria-label={current.name}>
            {queue.length > 1 && (
              <div className="ox-doc-title">
                <Glyph name={current.doc?.kind === 'Transcript' ? 'book' : 'file'} size={20} />
                <strong title={current.name}>{current.name}</strong>
                <small className="push">
                  Review {index + 1} of {queue.length}
                </small>
              </div>
            )}
          </div>
          {current.doc ? (
            <ReviewDocument
              key={index}
              value={profile}
              doc={current.doc}
              back={back}
              advance={advance}
              last={last}
              multiple={queue.length > 1}
              prior={prior}
              review={reviews[index]}
              remember={(state) => remember({ ...reviews, [index]: state })}
            />
          ) : (
            <>
              <div role="alert">{current.problem}</div>
              <div className="ox-modal-foot">
                <Action onClick={back}>Back</Action>
                <Action kind="primary" onClick={() => advance(profile)}>
                  {last
                    ? prior
                      ? 'Apply ' + count(prior, 'change')
                      : 'Finish review'
                    : 'Skip this file'}
                </Action>
              </div>
            </>
          )}
        </>
      )}
    </Modal>
  )
}

function ReviewDocument({
  doc,
  value,
  back,
  advance,
  last,
  multiple,
  review,
  remember,
  prior
}: {
  doc: DocumentFacts
  value: Profile
  back: () => void
  advance: (p: Profile, n?: number) => void
  last: boolean
  multiple: boolean
  review?: ReviewState
  remember: (state: ReviewState) => void
  prior: number
}): React.JSX.Element {
  function schoolName(target: string): string | undefined {
    if (target === 'new') return undefined
    return target === 'primary' ? value.school : value.otherSchools?.[Number(target)]?.school
  }
  const [edited, setEdited] = useState(review?.doc ?? doc)
  const suggested = destinationFor(value, edited.findings)
  const unchangedTarget =
    review &&
    schoolName(review.to) === review.target &&
    (review.to !== 'new' || suggested === 'new')
  const [to, move] = useState(unchangedTarget ? review.to : suggested)
  const [open, reveal] = useState<ImportField>()
  const [overrides, setOverrides] = useState<ReviewState['overrides']>(
    unchangedTarget ? review.overrides : {}
  )
  const rows = reviewFindings(value, edited.findings, to)
  const changes = rows.filter((r) => !r.unchanged || open === r.field)
  const same = rows.filter((r) => r.unchanged && open !== r.field)
  const chosen = changes
    .filter(
      (r) =>
        !r.blocked &&
        !r.tooLong &&
        !r.unchanged &&
        (overrides[r.field] ?? r.checked) &&
        !!r.value.trim()
    )
    .map((r) => r.field)
  const missingSchool = to === 'new' && !chosen.includes('school')
  const mismatch = rows.some((r) => r.blocked)
  const duplicate =
    to === 'new' && suggested !== 'new' && !!rows.find((r) => r.field === 'school')?.value.trim()
  const hasSchool = rows.some((r) => r.field === 'school')
  function record(): void {
    remember({ doc: edited, to, overrides, target: schoolName(to) })
  }
  function toggle(field: ImportField, checked: boolean): void {
    const next = { ...overrides }
    for (const key of groupedFields(field)) next[key] = checked
    setOverrides(next)
  }
  function update(field: ImportField, v: string): void {
    setEdited({
      ...edited,
      findings: edited.findings.map((f) => (f.field === field ? { ...f, value: v } : f))
    })
  }
  const total = prior + chosen.length
  const action = last ? (total ? 'Save ' + count(total, 'detail') : 'Done') : 'Review next'
  const invalid = duplicate || (missingSchool && chosen.length > 0)
  const anyEducation = rows.some((r) => academicFields.some((k) => k === r.field))
  const additions = changes.filter((r) => !r.unchanged && !r.conflict).length
  const replacements = changes.filter((r) => r.conflict).length
  const summary = [
    additions && count(additions, 'addition'),
    replacements && count(replacements, 'possible replacement')
  ]
    .filter(Boolean)
    .join(' · ')
  const using = value.draftFields ?? defaultHighlights
  return (
    <>
      {anyEducation && (
        <div className="ox-import-target">
          <span>School</span>
          <Choice
            label="Apply education to"
            value={to}
            onChange={(v) => {
              move(v)
              setOverrides({})
              reveal(undefined)
            }}
            options={[
              {
                value: 'primary',
                label: value.school || 'Primary school',
                detail: value.school ? 'Primary' : undefined
              },
              ...(value.otherSchools || []).map((s, i) => ({ value: String(i), label: s.school })),
              ...(hasSchool && (suggested === 'new' || to === 'new')
                ? [{ value: 'new', label: 'Add another school', icon: 'plus' as const }]
                : [])
            ]}
          />
        </div>
      )}
      <div className="ox-import-intro">
        <strong>{summary || 'Already up to date'}</strong>
        {doc.partial && (
          <small>Some pages or long fields were omitted. Review the details below.</small>
        )}
        {mismatch && (
          <small>
            School names differ. Keep the saved name and select only details that belong here.
          </small>
        )}
      </div>
      <div className="ox-findings">
        {changes.map((r) => {
          const expanded = open === r.field
          const checked = chosen.includes(r.field)
          const attached =
            (r.field === 'name' || using.some((v) => v === r.field)) &&
            (to === 'primary' || !academicFields.some((f) => f === r.field))
          return (
            <div key={r.field} className="ox-finding" data-open={expanded}>
              <div className="ox-finding-line">
                <label>
                  <input
                    type="checkbox"
                    checked={checked}
                    aria-label={'Use ' + fieldLabels[r.field]}
                    disabled={r.blocked || r.tooLong || r.unchanged || !r.value.trim()}
                    onChange={(e) => toggle(r.field, e.target.checked)}
                  />
                  <span>
                    <strong>{fieldLabels[r.field]}</strong>
                    {r.locked && <Glyph name="lock" size={13} />}
                    {r.conflict && !r.blocked && (
                      <small className="ox-replace-copy">
                        {checked ? 'Will replace saved value' : 'Keeping saved value'}
                      </small>
                    )}
                    {attached && <small>Used in drafts</small>}
                  </span>
                  <span>
                    {r.conflict ? (
                      <span className="ox-compare" data-replace={checked}>
                        <span>
                          <small>Saved</small>
                          {r.current}
                        </span>
                        <span>
                          <small>{doc.kind}</small>
                          {r.value || 'Enter a value'}
                        </span>
                      </span>
                    ) : (
                      <span>{r.value || 'Enter a value'}</span>
                    )}
                    {r.tooLong ? (
                      <small>
                        Shorten to {fieldLimits[r.field]} characters including saved items.
                      </small>
                    ) : r.unchanged ? (
                      <small>Already saved</small>
                    ) : (
                      !!r.current && !r.conflict && <small>Combines with saved items</small>
                    )}
                  </span>
                </label>
                <Control
                  label={'Review source for ' + fieldLabels[r.field]}
                  icon={expanded ? 'minus' : 'edit'}
                  size={16}
                  aria-expanded={expanded}
                  aria-controls={expanded ? 'source-' + r.field : undefined}
                  onClick={(e) => {
                    reveal(expanded ? undefined : r.field)
                    const line = e.currentTarget.closest('.ox-finding')
                    if (!expanded)
                      requestAnimationFrame(() => line?.scrollIntoView({ block: 'nearest' }))
                  }}
                />
              </div>
              {expanded && (
                <div className="ox-evidence" id={'source-' + r.field}>
                  <small>Source text</small>
                  <blockquote>{r.evidence}</blockquote>
                  <div className="ox-field">
                    Value to use
                    {r.field === 'level' || r.field === 'gradeType' ? (
                      <Choice
                        label={'Edit ' + fieldLabels[r.field]}
                        options={r.field === 'level' ? levels : ['Weighted', 'Unweighted']}
                        value={r.value}
                        onChange={(v) => update(r.field, v)}
                      />
                    ) : r.field === 'projects' ? (
                      <textarea
                        aria-label={'Edit ' + fieldLabels[r.field]}
                        rows={4}
                        maxLength={fieldLimits[r.field]}
                        value={r.value}
                        onChange={(e) => update(r.field, e.target.value)}
                      />
                    ) : (
                      <input
                        aria-label={'Edit ' + fieldLabels[r.field]}
                        maxLength={fieldLimits[r.field]}
                        value={r.value}
                        onChange={(e) => update(r.field, e.target.value)}
                      />
                    )}
                  </div>
                </div>
              )}
            </div>
          )
        })}
        {same.length > 0 && (
          <div className="ox-unchanged">
            <Disclosure icon="checkCircle" title={same.length + ' already saved'}>
              <dl>
                {same.map((f) => (
                  <div key={f.field}>
                    <dt>{fieldLabels[f.field]}</dt>
                    <dd>{f.current}</dd>
                  </div>
                ))}
              </dl>
            </Disclosure>
          </div>
        )}
      </div>
      {duplicate ? (
        <div role="alert">This school is already saved. Choose it above to update it.</div>
      ) : (
        invalid && <div role="alert">Select School to create a separate education record.</div>
      )}
      <div className="ox-modal-foot">
        <Action
          onClick={() => {
            record()
            back()
          }}
        >
          Back
        </Action>
        <div className="push" />
        {multiple && !last ? (
          <button
            className="ox-link"
            onClick={() => {
              record()
              advance(value)
            }}
          >
            Skip
          </button>
        ) : (
          <Cancel>Cancel</Cancel>
        )}
        <Action
          kind="primary"
          disabled={invalid}
          onClick={() => {
            record()
            advance(chosen.length ? applyFindings(value, edited, to, chosen) : value, chosen.length)
          }}
        >
          {action}
        </Action>
      </div>
    </>
  )
}
