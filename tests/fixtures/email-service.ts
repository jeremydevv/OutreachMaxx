import type { EmailStatus } from '../../src/preload/outreach'
import { readFileSync, writeFileSync } from 'node:fs'
const target = process.env.OUTREACH_TEST_STATE!
function state(): Record<string, unknown> {
  try {
    return JSON.parse(readFileSync(target, 'utf8'))
  } catch {
    return {}
  }
}
export async function getEmailStatus(): Promise<EmailStatus> {
  const s = state()
  return {
    connected: !!s.email,
    email: s.email ? 'student@example.com' : null,
    provider: s.email ? 'gmail' : null,
    available: { gmail: true, outlook: true }
  }
}
export async function connectEmail(): Promise<EmailStatus> {
  writeFileSync(target, JSON.stringify({ ...state(), email: true }))
  return getEmailStatus()
}
export function cancelEmailConnection(): void {
  /* fixture has no external consent */
}
export async function disconnectEmail(): Promise<EmailStatus> {
  writeFileSync(target, JSON.stringify({ ...state(), email: false }))
}
export class EmailSendError extends Error {
  uncertain = true
}
export async function sendEmail(message: unknown): Promise<{ providerMessageId: string }> {
  const s = state()
  writeFileSync(target, JSON.stringify({ ...s, sends: Number(s.sends || 0) + 1, message }))
  if (s.fail) throw new EmailSendError('Simulated connection loss')
  return { providerMessageId: 'fixture-provider-receipt' }
}
