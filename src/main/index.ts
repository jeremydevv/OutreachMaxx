import { registerOnboarding } from './onboarding-ipc'
import { electronSession } from './electron-session'
import { app, BrowserWindow, session, powerMonitor } from 'electron'
import { syncMail, cancelWork } from './desk-service'
import { join } from 'path'
import { mkdirSync, readFileSync } from 'node:fs'
import { optimizer, is } from '@electron-toolkit/utils'
import { installMenu } from './app-menu'
import { developmentBuild } from './browser-handoff'
import { registerSpaces } from './spaces-ipc'
import { registerOutreach } from './outreach-ipc'
import icon from '../../resources/icon.png?asset'

// Keep workspaces, browser sessions and credentials isolated by release channel.
const profile = developmentBuild() ? 'OutreachMaxx Development' : 'OutreachMaxx Desktop'
const dir = join(app.getPath('appData'), profile)
mkdirSync(dir, { recursive: true, mode: 0o700 })
app.setPath('userData', dir)
app.setPath('sessionData', dir)
app.setName(profile)
let handlerWindow: BrowserWindow | null = null

function createWindow(): void {
  // Create the browser window.
  const mainWindow = new BrowserWindow({
    width: 1120,
    height: 760,
    useContentSize: true,
    minWidth: 800,
    minHeight: 600,
    resizable: true,
    maximizable: true,
    fullscreenable: true,
    show: false,
    backgroundColor: '#ffffff',
    ...(process.platform === 'darwin' ? {} : { icon }),
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hidden' as const, trafficLightPosition: { x: 22, y: 28 } }
      : process.platform === 'win32'
        ? {
            titleBarStyle: 'hidden' as const,
            titleBarOverlay: {
              color: '#ffffff',
              symbolColor: '#42536b',
              height: 40
            }
          }
        : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  const updateFullscreen = (): void => {
    mainWindow.webContents.send('window:fullscreen', mainWindow.isFullScreen())
  }
  mainWindow.on('enter-full-screen', updateFullscreen)
  mainWindow.on('leave-full-screen', updateFullscreen)
  mainWindow.webContents.on('did-finish-load', updateFullscreen)
  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault())
  handlerWindow = mainWindow
  mainWindow.once('closed', () => {
    if (handlerWindow === mainWindow) handlerWindow = null
  })
  const desktop = electronSession(mainWindow)
  registerOnboarding(desktop)
  registerOutreach(desktop)
  registerSpaces(desktop)
  const renderer = !app.isPackaged && is.dev && process.env.ELECTRON_RENDERER_URL
  if (renderer) {
    const url = new URL(renderer)
    if (
      url.protocol !== 'http:' ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.username ||
      url.password
    )
      throw new Error('The development renderer must run on this computer.')
    mainWindow.loadURL(url.href)
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function nativeProfileActive(): boolean {
  try {
    const pid = Number(readFileSync(join(app.getPath('userData'), '.desktop-owner'), 'utf8').trim())
    if (!Number.isSafeInteger(pid) || pid <= 0) return false
    process.kill(pid, 0)
    return true
  } catch (e) {
    return !['ENOENT', 'ESRCH'].includes((e as NodeJS.ErrnoException).code || '')
  }
}
const hasLock = app.requestSingleInstanceLock() && !nativeProfileActive()
if (!hasLock) app.quit()
app.on('second-instance', () => {
  const window = BrowserWindow.getAllWindows()[0]
  if (window) {
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  }
})
app.whenReady().then(() => {
  if (!hasLock) return
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false)
  )
  session.defaultSession.setPermissionCheckHandler(() => false)
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  createWindow()
  installMenu(() => {
    if (handlerWindow && !handlerWindow.isDestroyed()) {
      handlerWindow.show()
      handlerWindow.webContents.send('spaces:open-settings')
    }
  })
  const sync = (): void => {
    void syncMail().catch(() => undefined)
  }
  const syncTimer = setInterval(sync, 120000)
  syncTimer.unref()
  powerMonitor.on('resume', sync)
  setTimeout(sync, 5000).unref()
  app.on('will-quit', () => {
    clearInterval(syncTimer)
    cancelWork()
  })

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
