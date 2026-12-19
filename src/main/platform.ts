// The reference build gets its platform from Electron. The Tauri service build
// resolves this module to src/desktop/platform.ts. No renderer can access it.
export { app, shell, dialog } from 'electron'

export function resourcesPath(): string {
  return process.resourcesPath
}

export function systemVersion(): string {
  return process.getSystemVersion()
}
