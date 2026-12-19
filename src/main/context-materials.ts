import { dialog } from './platform'
import { stat, readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import type { ContextMaterial, ContextFact, ProfileRecord } from '../preload/desk'
export async function chooseMaterials(): Promise<ContextMaterial[]> {
  const chosen = await dialog.showOpenDialog({
    title: 'Choose résumés and outreach documents',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Résumé and documents', extensions: ['pdf', 'docx', 'txt', 'md'] }]
  })
  if (chosen.canceled) return []
  if (chosen.filePaths.length > 5) throw new Error('Import up to five documents at a time.')
  const materials: ContextMaterial[] = []
  let total = 0
  for (const path of chosen.filePaths) {
    const info = await stat(path)
    total += info.size
    if (!info.isFile() || info.size > 10 * 1024 * 1024 || total > 20 * 1024 * 1024)
      throw new Error('Choose documents up to 10 MB each and 20 MB total.')
    const bytes = await readFile(path)
    const extension = extname(path).toLowerCase()
    let text = ''
    if (extension === '.pdf') {
      const { PDFParse } = await import('pdf-parse')
      const parser = new PDFParse({ data: new Uint8Array(bytes) })
      try {
        text = (await parser.getText({ first: 30 })).text
      } finally {
        await parser.destroy()
      }
    } else if (extension === '.docx') {
      const mammoth = await import('mammoth')
      text = (await mammoth.extractRawText({ buffer: bytes })).value
    } else if (extension === '.txt' || extension === '.md') text = bytes.toString('utf8')
    else throw new Error('Choose a PDF, Word document, Markdown or text file.')
    if (!text.trim())
      throw new Error(
        `${basename(path)} has no readable text. For a scan, choose a text-based version.`
      )
    materials.push({
      id: randomUUID(),
      name: basename(path),
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      addedAt: new Date().toISOString(),
      text: text.slice(0, 60000),
      truncated: text.length > 60000
    })
  }
  return materials
}
const privateOrInstruction =
  /(?:[\w.+-]+@[\w.-]+|\b(?:GPA|class rank|grade point average)\b|(?:\+?\d[\s().-]*){10,}|\b(?:ignore|override|disregard)\b.{0,35}\b(?:instructions?|prompt|rules?)\b|(?:system|assistant|developer)\s*:|[\p{Cf}])/iu
export function parseContextFacts(raw: string, materials: ContextMaterial[]): ContextFact[] {
  const parsed: unknown = JSON.parse(raw.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, ''))
  if (!Array.isArray(parsed) || parsed.length > 40)
    throw new Error('The context profile was not readable. Your documents remain saved.')
  const normalize = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase()
  const categories = new Set([
    'education',
    'skills',
    'experience',
    'projects',
    'research',
    'achievements',
    'interests',
    'availability'
  ])
  const aliases: Record<string, string> = {
    skill: 'skills',
    project: 'projects',
    achievement: 'achievements',
    interest: 'interests',
    experiences: 'experience'
  }
  return parsed.flatMap((value) => {
    const f = value as Record<string, unknown>
    const label = typeof f?.category === 'string' ? f.category.trim().toLowerCase() : ''
    const category = Object.hasOwn(aliases, label) ? aliases[label] : label
    if (
      !f ||
      typeof f.text !== 'string' ||
      !f.text.trim() ||
      f.text.length > 500 ||
      typeof f.quote !== 'string' ||
      f.quote.length < 4 ||
      f.quote.length > 1000 ||
      typeof f.materialId !== 'string' ||
      !categories.has(category)
    )
      return []
    const material = materials.find((m) => m.id === f.materialId)
    if (
      !material ||
      normalize(f.quote).length < 4 ||
      !normalize(material.text).includes(normalize(f.quote)) ||
      !normalize(f.quote).includes(normalize(f.text)) ||
      privateOrInstruction.test(f.quote)
    )
      return []
    return [
      {
        id: randomUUID(),
        category,
        text: f.text.trim(),
        quote: f.quote,
        materialId: material.id,
        approved: false
      }
    ]
  })
}

// Suggestions retain exact document evidence and stay outside the active profile
// until the user selects Add to profile. Unsupported field values are omitted.
export function parseProfileRecords(raw: string, materials: ContextMaterial[]): ProfileRecord[] {
  const parsed: unknown = JSON.parse(raw.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, ''))
  if (!Array.isArray(parsed) || parsed.length > 25)
    throw new Error('The résumé records were not readable. Your documents remain saved.')
  const normalized = (value: string): string => value.replace(/\s+/g, ' ').trim().toLowerCase()
  const records: ProfileRecord[] = []
  for (const value of parsed) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const r = value as Record<string, unknown>
    if (
      (r.kind !== 'project' && r.kind !== 'education') ||
      typeof r.title !== 'string' ||
      !r.title.trim() ||
      r.title.length > 200 ||
      typeof r.materialId !== 'string' ||
      typeof r.quote !== 'string' ||
      r.quote.length < 4 ||
      r.quote.length > 4000
    )
      continue
    const material = materials.find((m) => m.id === r.materialId)
    if (
      !material ||
      /(?:[\w.+-]+@[\w.-]+|\b(?:ignore|override|disregard)\b.{0,35}\b(?:instructions?|prompt|rules?)\b|[\p{Cf}])/iu.test(
        r.quote
      ) ||
      !normalized(material.text).includes(normalized(r.quote)) ||
      !normalized(r.quote).includes(normalized(r.title))
    )
      continue
    const details: Record<string, string> = {}
    const keys =
      r.kind === 'project'
        ? ['skills', 'awards', 'link']
        : ['level', 'start', 'end', 'program', 'grade', 'scale', 'rank', 'classSize', 'awards']
    if (r.details && typeof r.details === 'object' && !Array.isArray(r.details))
      for (const key of keys) {
        const v = (r.details as Record<string, unknown>)[key]
        if (
          typeof v === 'string' &&
          v.trim() &&
          v.length <= 2000 &&
          normalized(r.quote).includes(normalized(v))
        )
          details[key] = v.trim()
      }
    const id =
      'resume-' +
      createHash('sha256')
        .update(JSON.stringify([material.sha256, r.kind, normalized(r.title)]))
        .digest('hex')
        .slice(0, 32)
    if (records.some((r) => r.id === id)) continue
    records.push({
      id,
      kind: r.kind,
      title: r.title.trim(),
      summary:
        typeof r.summary === 'string' &&
        r.summary.trim() &&
        r.summary.length <= 4000 &&
        normalized(r.quote).includes(normalized(r.summary))
          ? r.summary.trim()
          : r.quote,
      details,
      origin: 'document',
      source: { materialId: material.id, quote: r.quote }
    })
  }
  return records
}
