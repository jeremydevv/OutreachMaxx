// One renderer owns a session. Transports validate the sender before dispatching.
// Both desktop hosts use the same request handlers, approvals and cancellation rules.
export type Handler = (...args: never[]) => unknown

export interface View {
  isDestroyed(): boolean
  webContents: { send(channel: string, ...args: unknown[]): void }
}

export interface DesktopSession extends View {
  handle(channel: string, handler: Handler): void
  onClose(cleanup: () => void): void
  onNavigate(cleanup: () => void): void
  settingsEnabled(enabled: boolean): void
  afterSave(ready: boolean): void
}
