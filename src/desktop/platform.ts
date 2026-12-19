import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import { native } from './protocol'

// The Rust host supplies the application data directory. Resource paths are
// anchored to the packaged service itself, never a directory from the webview.
const directory = process.argv[2]
if (!directory || !isAbsolute(directory)) throw Error('No desktop profile selected.')
declare const __APP_VERSION__: string
export const app = {
  isPackaged: true,
  getPath(name: 'userData' | 'home'): string {
    return name === 'home' ? homedir() : directory
  },
  getName: () => 'OutreachMaxx',
  getVersion: () => __APP_VERSION__,
  getAppPath: () => resourcesPath()
}
export function resourcesPath(): string {
  return resolve(__dirname, '../..')
}
export function systemVersion(): string {
  return process.argv[3] || '0.0'
}
export const shell = {
  async openExternal(url: string): Promise<void> {
    await native({ action: 'external', url })
  }
}
export const dialog = {
  async showOpenDialog(options: {
    filters?: unknown
  }): Promise<{ canceled: boolean; filePaths: string[] }> {
    const { filePaths = [] } = await native({
      action: 'documents',
      kind: options.filters ? 'materials' : 'attachments'
    })
    return { canceled: !filePaths.length, filePaths }
  }
}
