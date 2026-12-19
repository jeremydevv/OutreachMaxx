import { readOAuthClient } from '../../src/main/oauth-config'
import { readFileSync } from 'node:fs'
import { publishState } from './publish-state.mjs'
import type { EmailStatus } from '../../src/preload/outreach'
import type { Saved } from '../../src/main/email-service'
export async function authorizeEmail(provider: Saved['provider']): Promise<Saved> {
  if (!readOAuthClient(provider).clientId) throw new Error('Missing desktop registration.')
  const path = process.env.OUTREACH_TEST_STATE!
  const state = JSON.parse(readFileSync(path, 'utf8'))
  const count = (state[provider] || 0) + 1
  publishState(path, { ...state, [provider]: count })
  const email =
    provider === 'gmail'
      ? (count >= 2 ? 'school' : 'personal') + '@example.test'
      : 'work@example.test'
  return {
    provider,
    email,
    accessToken: 'fixture',
    refreshToken: 'fixture',
    expiresAt: Date.now() + 3600000
  }
}
export function cancelEmailConnection(): void {
  /* No external login to cancel. */
}
export async function getEmailStatus(): Promise<EmailStatus> {
  return {
    connected: false,
    email: null,
    provider: null,
    available: {
      gmail: Boolean(readOAuthClient('gmail').clientId),
      outlook: Boolean(readOAuthClient('outlook').clientId)
    }
  }
}
export async function disconnectEmail(): Promise<void> {
  /* No external account to revoke. */
}
export const connectEmail = authorizeEmail
export async function sendEmail(): Promise<never> {
  throw Error('Legacy transport unused')
}
export class EmailSendError extends Error {}
