import type { Profile, Candidate, Draft } from '../preload/outreach'

export function text(value: unknown, label: string, max: number, required = true): string {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim()))
    throw new Error(`Check ${label}.`)
  return value.trim()
}
export function emailAddress(value: unknown): string {
  const email = text(value, 'email address', 254)
  if (
    !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}$/.test(
      email
    )
  )
    throw new Error('Check the email address.')
  return email.toLowerCase()
}
export function publicSource(value: unknown): string {
  const raw = text(value, 'university source URL', 2000)
  const url = new URL(raw)
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !/\.(edu|ac\.[a-z]{2}|edu\.[a-z]{2})$/i.test(url.hostname)
  )
    throw new Error('Use an HTTPS university page (.edu or .ac country domain).')
  return url.href
}
export function validateProfile(value: unknown): Profile {
  if (!value || typeof value !== 'object') throw new Error('Enter your name and interests.')
  const p = value as Record<string, unknown>
  const name = text(p.name, 'your name', 100)
  if (!Array.isArray(p.interests) || p.interests.length < 1 || p.interests.length > 12)
    throw new Error('Choose between 1 and 12 interests.')
  return {
    name,
    education: text(p.education, 'education', 80),
    school: text(p.school ?? '', 'school', 150, false),
    location: text(p.location ?? '', 'location', 150, false),
    availability: text(p.availability ?? '', 'availability', 300, false),
    interests: [...new Set(p.interests.map((x) => text(x, 'interest', 60)))]
  }
}
export function parseCandidates(raw: string): Candidate[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, ''))
  } catch {
    throw new Error('Research returned an unreadable result. Try again.')
  }
  if (!Array.isArray(parsed) || parsed.length > 10)
    throw new Error('Research must return a short list of professors.')
  return parsed.map((value, index) => {
    if (!value || typeof value !== 'object')
      throw new Error('Research returned an invalid professor.')
    const p = value as Record<string, unknown>
    return {
      id: `candidate-${index}`,
      name: text(p.name, 'professor name', 150),
      institution: text(p.institution, 'institution', 200),
      email: emailAddress(p.email),
      sourceUrl: publicSource(p.sourceUrl),
      summary: text(p.summary, 'research summary', 1000),
      sourceExcerpt: p.sourceExcerpt ? text(p.sourceExcerpt, 'source excerpt', 1200) : undefined,
      eligibility: text(
        p.eligibility ?? 'Not confirmed — ask about high-school participation.',
        'eligibility',
        500
      ),
      verified: false
    }
  })
}
export function validateDraft(draft: Draft): Draft {
  emailAddress(draft.to)
  const subject = text(draft.subject, 'subject', 200)
  if (/[\r\n]/.test(subject)) throw new Error('The subject must be one line.')
  const body = text(draft.body, 'email body', 20000)
  return { ...draft, subject, body }
}
export function beginSend(
  draft: Draft,
  candidate: Candidate,
  revision: number,
  from: string
): Draft {
  if (!['draft', 'failed'].includes(draft.status))
    throw new Error('This email is already sent, sending, or on hold. Check the approval queue.')
  if (draft.revision !== revision)
    throw new Error('This draft changed. Review the latest version before sending.')
  if (!candidate.verified)
    throw new Error('The professor email must be verified on a university page before sending.')
  if (draft.candidateId !== candidate.id || draft.to !== candidate.email)
    throw new Error('The recipient changed. Create a new review.')
  return {
    ...validateDraft(draft),
    status: 'sending',
    from: emailAddress(from),
    error: undefined,
    updatedAt: new Date().toISOString()
  }
}
export function finishSend(
  draft: Draft,
  result: 'accepted' | 'uncertain' | 'rejected',
  providerMessageId?: string
): Draft {
  return {
    ...draft,
    status: result === 'accepted' ? 'sent' : result === 'uncertain' ? 'unknown' : 'failed',
    providerMessageId,
    updatedAt: new Date().toISOString(),
    error:
      result === 'uncertain'
        ? 'The provider may have accepted this email. Check Sent mail before taking further action.'
        : result === 'rejected'
          ? 'The provider rejected this attempt. Reconnect your email, then review and retry.'
          : undefined
  }
}
export function recoverSending(draft: Draft): Draft {
  return draft.status === 'sending' ? finishSend(draft, 'uncertain') : draft
}
