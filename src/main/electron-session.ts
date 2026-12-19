import { app, ipcMain, Menu, type BrowserWindow } from 'electron'
import type { DesktopSession } from './session'

export function electronSession(window: BrowserWindow): DesktopSession {
  const channels = new Set<string>()
  let leaving: 'quit' | 'close' | undefined
  const quitting = (): void => {
    leaving = 'quit'
  }
  app.on('before-quit', quitting)
  window.on('close', () => {
    leaving ??= 'close'
  })
  window.once('closed', () => {
    app.removeListener('before-quit', quitting)
    for (const channel of channels) ipcMain.removeHandler(channel)
  })
  return {
    webContents: window.webContents,
    isDestroyed: () => window.isDestroyed() || window.webContents.isDestroyed(),
    handle(channel, handler) {
      if (channels.has(channel)) throw Error('Duplicate desktop handler')
      channels.add(channel)
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, (event, ...args) => {
        if (
          window.isDestroyed() ||
          event.sender !== window.webContents ||
          event.senderFrame !== window.webContents.mainFrame
        )
          throw Error('Unavailable')
        return handler(...(args as never[]))
      })
    },
    onClose: (cleanup) => window.once('closed', cleanup),
    onNavigate: (cleanup) => window.webContents.on('did-start-navigation', cleanup),
    settingsEnabled(enabled) {
      const item = Menu.getApplicationMenu()?.getMenuItemById('spaces-settings')
      if (item) item.enabled = enabled === true
    },
    afterSave(ready) {
      const resume = leaving
      leaving = undefined
      if (ready !== true) return
      setImmediate(() => {
        if (window.isDestroyed()) return
        if (resume === 'quit') app.quit()
        else if (resume === 'close') window.close()
        else window.webContents.reload()
      })
    }
  }
}
