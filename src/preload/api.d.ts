import type { OutreachApi } from './outreach'
import type { DeskApi } from './desk'
export type ApiProvider = 'openai' | 'anthropic' | 'openrouter'
export type VerifyResult =
  { status: 'connected'; message: string } | { status: 'invalid' | 'unavailable'; message: string }
export type ModelOption = { id: string; label: string }
export type ConnectionStatus = { connected: boolean; providerName: string | null }
export type AuthEvent =
  { type: 'connected' } | { type: 'canceled' } | { type: 'error'; message: string }

export interface OutreachMaxxApi extends OutreachApi, DeskApi {
  spaces: import('./spaces').SpacesApi
  signOutAccount(): Promise<void>
  getAccountStatus(): Promise<{ connected: boolean; email?: string }>
  startAccountSignIn(): Promise<{ ok: true; code: string } | { ok: false; message: string }>
  cancelAccountSignIn(): Promise<void>
  onAccountEvent(callback: (event: AuthEvent) => void): () => void

  getStatus(): Promise<ConnectionStatus>
  verifyAndSaveKey(provider: ApiProvider, key: string): Promise<VerifyResult>
  startChatGPT(): Promise<{ ok: true } | { ok: false; message: string }>
  cancelChatGPT(): Promise<void>
  openProviderHelp(provider: ApiProvider | 'gmail' | 'outlook'): Promise<void>
  onAuthEvent(callback: (event: AuthEvent) => void): () => void
}

declare global {
  interface Window {
    outreachmaxx?: OutreachMaxxApi
  }
}
