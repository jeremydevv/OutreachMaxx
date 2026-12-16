import type { Contact } from './model'
import { keyOf } from './tokens'

export const contactFields = {
  name: 'Full name',
  role: 'Role',
  org: 'Organization',
  department: 'Lab or team',
  area: 'Focus',
  region: 'Location',
  phone: 'Phone',
  website: 'Website',
  linkedIn: 'LinkedIn profile',
  history: 'Career history',
  otherEmail: 'Other email'
} as const
export type ContactField = keyof typeof contactFields
export type ContactValues = Partial<Record<ContactField, string>>
type DetailOrigin = 'Signature' | 'You' | 'Confirmed' | 'Public profile'
export interface Update {
  field: ContactField
  value: string
  at: number
}
export interface ContactExtras {
  directoryValues?: ContactValues
  edits?: ContactValues
  department?: string
  phone?: string
  website?: string
  photo?: string
  linkedIn?: string
  history?: string
  otherEmail?: string
  fieldOrigins?: Partial<Record<ContactField, DetailOrigin>>
  suggestions?: Update[]
  ignored?: ContactValues
  contactUpdatedAt?: number
  signatureCheckedAt?: number
}
export const fieldKeys = Object.keys(contactFields) as ContactField[]
const aliases: Record<string, ContactField> = {
  role: 'role',
  title: 'role',
  organization: 'org',
  company: 'org',
  institution: 'org',
  department: 'department',
  lab: 'department',
  team: 'department',
  location: 'region',
  phone: 'phone',
  office: 'phone',
  mobile: 'phone',
  tel: 'phone',
  website: 'website',
  web: 'website',
  linkedin: 'linkedIn',
  'linkedin url': 'linkedIn',
  email: 'otherEmail',
  'e-mail': 'otherEmail'
}
const phone = /^\+?\d?[\d()\s.-]{7,23}(?:\s*(?:ext\.?|x)\s*\d{1,6})?$/i
const email = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/
const web = /^(?:https?:\/\/)?(?:[a-z\d-]+\.)+[a-z]{2,}(?:\/[^\s<>]*)?$/i
export function validDetail(field: ContactField, value: string): boolean {
  if (!value) return !['name', 'org', 'role'].includes(field)
  if (field === 'history') return value.length <= 900
  if (value.length > 160) return false
  if (field === 'linkedIn')
    return /^(?:https:\/\/)?(?:www\.)?linkedin\.com\/in\/[\w%.-]+\/?(?:\?[^\s<>]*)?$/i.test(value)
  if (field === 'phone') return phone.test(value) && value.replace(/\D/g, '').length >= 7
  if (field === 'website') return web.test(value)
  if (field === 'otherEmail') return email.test(value)
  return true
}
// Only look inside a short signature on the latest inbound message. Ignore quotes, forwards,
// mail headers and prose. A second address never replaces the address routing this thread.
export function signatureDetails(body: string): ContactValues {
  const lines = body.split(/\r?\n/).slice(0, 200)
  const end = lines.findIndex((s) =>
    /^\s*(?:>|on .+wrote:|from:|--+\s*(?:original|forwarded) message)/i.test(s)
  )
  const own = lines
    .slice(0, end === -1 ? undefined : end)
    .map((s) => s.trim())
    .filter(Boolean)
  const mark = own.findLastIndex((s) =>
    /^(?:--|thank you|thanks|best(?: wishes| regards)?|sincerely|regards|kind regards|warmly|cheers)[,!.\s]*$/i.test(
      s
    )
  )
  const tail = mark < 0 ? own.slice(-5) : own.slice(mark + 1, mark + 10)
  const result: ContactValues = {}
  for (const line of tail) {
    for (const part of line.split(/\s+[|·]\s+/)) {
      const pair = part.match(/^([a-z -]{2,14})\s*:\s*(.+)/i)
      // No sign-off means we require an unambiguous signature block.
      if (mark < 0 && !pair) continue
      const text = (pair?.[2] ?? part).trim()
      const field =
        validDetail('linkedIn', text) && text
          ? 'linkedIn'
          : pair
            ? Object.hasOwn(aliases, keyOf(pair[1]))
              ? aliases[keyOf(pair[1])]
              : undefined
            : phone.test(text)
              ? 'phone'
              : web.test(text)
                ? 'website'
                : email.test(text)
                  ? 'otherEmail'
                  : undefined
      if (!field || !text || !validDetail(field, text)) continue
      if (mark < 0 && !['phone', 'website', 'linkedIn', 'otherEmail'].includes(field)) continue
      result[field] = text
    }
  }
  if (mark < 0 && Object.keys(result).length < 2) return {}
  return result
}

export function learnContact(person: Contact, body: string, at: number): Contact {
  if (at < (person.signatureCheckedAt ?? person.contactUpdatedAt ?? 0)) return person
  const props = signatureDetails(body)
  const next = { ...person, fieldOrigins: { ...person.fieldOrigins } }
  let pending = [...(person.suggestions ?? [])]
  let updated = false
  for (const field of fieldKeys) {
    const value = props[field]
    if (!value) continue
    const key = keyOf(value)
    if (field === 'otherEmail' && key === keyOf(person.email)) continue
    pending = pending.filter((u) => u.field !== field)
    if (key === keyOf(person[field] || '') || key === keyOf(person.ignored?.[field] || '')) continue
    const origin = person.fieldOrigins?.[field]
    if ((!person[field] && !origin) || origin === 'Signature') {
      next[field] = value
      next.fieldOrigins[field] = 'Signature'
      updated = true
    } else pending.push({ field, value, at })
  }
  return {
    ...next,
    suggestions: pending,
    signatureCheckedAt: at,
    contactUpdatedAt: updated ? at : person.contactUpdatedAt
  }
}

export function editDetails(person: Contact, patch: ContactValues): Partial<Contact> {
  const changes: Partial<Contact> = {}
  const fieldOrigins = { ...person.fieldOrigins }
  const ignored = { ...person.ignored }
  let suggestions = person.suggestions
  for (const field of fieldKeys) {
    const v = patch[field]?.trim()
    if (v === undefined || !validDetail(field, v) || v === (person[field] ?? '')) continue
    changes[field] = v
    if (field === 'area' && person.draftIssue && v) changes.draftIssue = undefined
    fieldOrigins[field] = 'You'
    delete ignored[field]
    suggestions = suggestions?.filter((u) => u.field !== field || keyOf(v) !== keyOf(u.value))
  }
  if (person.evidence) {
    const original = { ...person.directoryValues }
    for (const k of ['name', 'org', 'role', 'website'] as const) {
      if (!(k in changes)) continue
      original[k] ??= person[k] ?? ''
      if (changes[k] === original[k]) delete fieldOrigins[k]
      if (person.decision === 'Ready' && !person.messages.length) changes.decision = 'Needs review'
    }
    changes.directoryValues = original
  }
  return { ...changes, fieldOrigins, ignored, suggestions }
}
export function decideDetail(p: Contact, update: Update, accept: boolean): Partial<Contact> {
  const { field, value } = update
  return {
    suggestions: p.suggestions?.filter((u) => u.field !== field),
    ...(accept
      ? { [field]: value, fieldOrigins: { ...p.fieldOrigins, [field]: 'Confirmed' } }
      : { ignored: { ...p.ignored, [field]: value } })
  }
}
