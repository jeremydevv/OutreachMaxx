import { readFindings, type DocumentFacts } from './documentFacts'

const maxDocument = 10 * 1024 * 1024
export const acceptedDocuments = '.pdf,.docx,.txt,.md'
const timeoutMessage = 'This file took too long to read. Try a shorter text-based copy.'

export async function readWord(file: File): Promise<string> {
  // Keep decompression and XML parsing off the renderer thread. No HTML is rendered.
  const worker = new Worker(new URL('./word.worker.ts', import.meta.url), { type: 'module' })
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    const data = await file.arrayBuffer()
    return await new Promise<string>((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error(timeoutMessage)), 15000)
      worker.onmessage = ({ data }) =>
        typeof data === 'string' ? resolve(data) : reject(new Error())
      worker.onerror = () => reject(new Error())
      worker.postMessage(data, [data])
    })
  } finally {
    clearTimeout(timeout)
    worker.terminate()
  }
}

async function readPDF(file: File): Promise<{ text: string; partial: boolean }> {
  const [{ getDocument, GlobalWorkerOptions }, { default: workerUrl }] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  ])
  GlobalWorkerOptions.workerSrc = workerUrl
  const task = getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false,
    verbosity: 0
  })
  try {
    const doc = await task.promise
    let text = ''
    let pages = 0
    for (let page = 1; page <= Math.min(30, doc.numPages) && text.length < 60000; page++) {
      const content = await doc.getPage(page)
      const rows = await content.getTextContent()
      for (const part of rows.items) {
        if ('str' in part) text += part.str + (part.hasEOL ? '\n' : ' ')
      }
      text += '\n'
      content.cleanup()
      pages++
    }
    return { text, partial: pages < doc.numPages || text.length > 60000 }
  } finally {
    await task.destroy()
  }
}

// Only the fields explicitly reviewed and accepted by the user go into session data.
export async function readLocalDocument(file: File): Promise<DocumentFacts> {
  if (file.size > maxDocument) throw new Error('This file is over 10 MB. Choose a smaller copy.')
  const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
  if (!acceptedDocuments.split(',').includes(ext))
    throw new Error('Choose a PDF, DOCX, TXT or Markdown file.')
  let text = ''
  let partial = false
  try {
    if (ext === '.pdf') ({ text, partial } = await readPDF(file))
    else if (ext === '.docx') text = await readWord(file)
    else text = await file.text()
  } catch (error) {
    if (error instanceof Error && error.name === 'PasswordException')
      throw new Error('This PDF is locked. Choose a copy without a password.')
    if (error instanceof Error && error.message === timeoutMessage) throw error
    throw new Error(
      'Couldn’t read this document. Try exporting it as a text-based PDF or TXT file.'
    )
  }
  if (!text.trim())
    throw new Error('No readable text found. For scans, choose a copy with selectable text.')
  const doc = readFindings(text, file.name)
  if (!doc.findings.length)
    throw new Error(
      'No profile details recognized. Try labeled sections or enter your details manually.'
    )
  return { ...doc, partial: partial || doc.partial }
}
