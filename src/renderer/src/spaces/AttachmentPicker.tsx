import { useEffect, useRef, useState } from 'react'
import { count, type Contact } from './model'
import { Glyph } from './Glyph'
import { Cancel, Action, Modal } from './UI'
import { useWorkspace } from './useWorkspace'
import { readWord } from './localDocuments'

function fileSize(bytes: number): string {
  return bytes >= 1048576
    ? (bytes / 1048576).toFixed(1) + ' MB'
    : Math.max(1, Math.ceil(bytes / 1024)) + ' KB'
}

async function coverPDF(file: File): Promise<string> {
  const [{ getDocument, GlobalWorkerOptions }, { default: src }] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  ])
  GlobalWorkerOptions.workerSrc = src
  const task = getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false,
    verbosity: 0,
    maxImageSize: 16_000_000
  })
  try {
    const page = await (await task.promise).getPage(1)
    const { width, height } = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: 650 / Math.max(width, height) })
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(viewport.width)
    canvas.height = Math.ceil(viewport.height)
    await page.render({ canvas, viewport }).promise
    return canvas.toDataURL('image/png')
  } finally {
    await task.destroy()
  }
}

function FilePreview({ file }: { file: File }): React.JSX.Element {
  const ext = file.name.split('.').at(-1)?.toLowerCase() ?? ''
  const [page, show] = useState<{ text?: string; image?: string }>()
  useEffect(() => {
    let active = true
    let local: string | undefined
    async function render(): Promise<{ text?: string; image?: string }> {
      if (ext === 'pdf') return { image: await coverPDF(file) }
      if (ext === 'docx') return { text: (await readWord(file)).slice(0, 1400) }
      if (['md', 'txt', 'csv', 'rtf'].includes(ext))
        return { text: await file.slice(0, 1400).text() }
      if (/^(png|jpg|jpeg|webp|gif)$/.test(ext) && /^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
        local = URL.createObjectURL(file)
        return { image: local }
      }
      return {}
    }
    render()
      .catch(() => ({}))
      .then((result) => {
        if (active) show(result)
      })
    return () => {
      active = false
      if (local) URL.revokeObjectURL(local)
    }
  }, [file, ext])
  return (
    <div className="ox-file-preview" aria-label="Attachment preview">
      {page?.image ? (
        <img src={page.image} alt={file.name} onError={() => show({})} />
      ) : page?.text ? (
        <div className="ox-paper">
          <strong>{page.text.split('\n')[0]}</strong>
          {page.text.split('\n').slice(1).join('\n')}
        </div>
      ) : page ? (
        <div className="ox-file-placeholder">
          <Glyph name="file" size={32} />
          <strong>{ext.toUpperCase().slice(0, 8)}</strong>
        </div>
      ) : (
        <span className="ox-busy" />
      )}
      <div>
        <strong>{file.name}</strong>
        <small>
          {fileSize(file.size)}
          {page?.image && ext === 'pdf'
            ? ' · First page'
            : page && !page.image && !page.text
              ? ' · No preview available'
              : ''}
        </small>
      </div>
    </div>
  )
}

export function AttachmentPicker({
  current,
  selected,
  close
}: {
  current: Contact
  selected: Contact[]
  close: () => void
}): React.JSX.Element {
  const { change, notify, data } = useWorkspace()
  const { resume } = data.profile
  const picker = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File>()
  const [problem, warn] = useState('')
  const [batch, setBatch] = useState(false)
  const available = selected.filter((c) => c.draft && !c.draft.held && !c.draft.attachment)
  const allowBatch = available.length > 1 && available.some((c) => c.id === current.id)
  const targets = batch && allowBatch ? available : [current]
  function attach(): void {
    if (!file || problem) return
    const ids = new Set(targets.map((p) => p.id))
    change((s) => ({
      ...s,
      people: s.people.map((c) =>
        ids.has(c.id) && c.draft && !c.draft.held && !c.draft.attachment
          ? { ...c, draft: { ...c.draft, attachment: file.name, attachmentFile: file } }
          : c
      )
    }))
    close()
    notify({
      text: 'File attached to ' + count(ids.size, 'draft'),
      action: 'Undo',
      run: () => {
        change((s) => ({
          ...s,
          people: s.people.map((c) =>
            ids.has(c.id) && !c.draft?.held && c.draft?.attachmentFile === file
              ? { ...c, draft: { ...c.draft, attachment: undefined, attachmentFile: undefined } }
              : c
          )
        }))
      }
    })
  }
  function choose(file: File): void {
    setFile(undefined)
    if (!file.size || file.size > 10 * 1024 * 1024) {
      warn('Choose a nonempty file up to 10 MB.')
      return
    }
    warn('')
    setFile(file)
  }
  return (
    <Modal title="Attach file" className="ox-attach-sheet" onClose={close}>
      <input
        type="file"
        aria-label="Choose attachment"
        hidden
        ref={picker}
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) choose(file)
          e.target.value = ''
        }}
      />
      {resume && (
        <button
          className="ox-saved-file"
          aria-pressed={resume === file}
          onClick={() => choose(resume)}
        >
          <Glyph name="file" size={22} />
          <span>
            <strong>Use profile résumé</strong>
            <small>
              {resume.name} · {fileSize(resume.size)}
            </small>
          </span>
          <Glyph name={resume === file ? 'checkCircle' : 'plus'} size={19} />
        </button>
      )}
      <button className="ox-choose-file" onClick={() => picker.current?.click()}>
        <Glyph name="upload" size={22} />
        <span>
          <strong>{file ? 'Choose a different file' : 'Choose from computer'}</strong>
          <small>Up to 10 MB</small>
        </span>
        <Glyph name={file ? 'edit' : 'plus'} size={17} />
      </button>
      {file && <FilePreview key={file.name + file.lastModified} file={file} />}
      {problem && <p role="alert">{problem}</p>}
      <div className="ox-attach-scope">
        <strong>For {current.name}</strong>
        {allowBatch && (
          <label>
            <input
              type="checkbox"
              checked={batch}
              onChange={(e) => setBatch(e.currentTarget.checked)}
            />
            Also attach to {count(available.length - 1, 'other selected draft')}
          </label>
        )}
        {allowBatch && available.length < selected.length && (
          <small>Drafts with attachments stay unchanged.</small>
        )}
      </div>
      <div className="ox-modal-foot">
        <Cancel>Cancel</Cancel>
        <Action kind="primary" icon="attachment" disabled={!file || !!problem} onClick={attach}>
          Attach to {count(targets.length, 'draft')}
        </Action>
      </div>
    </Modal>
  )
}
