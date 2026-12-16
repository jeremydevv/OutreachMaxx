import { AccountAuth } from './account-auth'
import { app, BrowserWindow, ipcMain, shell, session, powerMonitor } from 'electron'
import { syncMail, cancelWork } from './desk-service'
import { join } from 'path'
import { mkdirSync } from 'node:fs'
import { optimizer, is } from '@electron-toolkit/utils'
import { installMenu } from './app-menu'
import { developmentBuild } from './browser-handoff'
import { registerSpaces } from './spaces-ipc'
import { registerOutreach } from './outreach-ipc'
import icon from '../../resources/icon.png?asset'
import { readCredentials, updateCredentials } from './credentials'
import { verifyProviderKey } from './provider-keys'
import { ChatGPTAuth } from './chatgpt-auth'
import type { ApiProvider, VerifyResult } from '../preload/api'

// Keep workspaces, browser sessions and credentials isolated by release channel.
const profile = developmentBuild() ? 'OutreachMaxx Development' : 'OutreachMaxx Desktop'
const dir = join(app.getPath('appData'), profile)
mkdirSync(dir, { recursive: true, mode: 0o700 })
app.setPath('userData', dir)
app.setPath('sessionData', dir)
app.setName(profile)
const providerNames: Record<ApiProvider, string> = {
  openai: 'OpenAI',
  anthropic: 'Claude',
  openrouter: 'OpenRouter'
}
const providerHelp: Record<ApiProvider | 'gmail' | 'outlook', string> = {
  gmail: 'https://github.com/jeremydevv/OutreachMaxx#gmail',
  outlook: 'https://github.com/jeremydevv/OutreachMaxx#outlook',
  openai: 'https://platform.openai.com/api-keys',
  anthropic: 'https://platform.claude.com/settings/keys',
  openrouter: 'https://openrouter.ai/settings/keys'
}

function isProvider(value: unknown): value is ApiProvider {
  return value === 'openai'
}

const ipcChannels = [
  'account:status',
  'account:start',
  'account:cancel',
  'account:signout',
  'onboarding:status',
  'onboarding:verify-key',
  'onboarding:provider-help',
  'onboarding:start-chatgpt',
  'onboarding:cancel-chatgpt'
]
let handlerWindow: BrowserWindow | null = null
function registerOnboardingHandlers(window: BrowserWindow): void {
  for (const channel of ipcChannels) ipcMain.removeHandler(channel)
  handlerWindow = window
  const chatgptAuth = new ChatGPTAuth(window)
  const fromWindow = (sender: Electron.WebContents): boolean => sender === window.webContents
  const accountAuth = new AccountAuth(window)
  for (const [channel, action] of [
    ['account:signout', () => accountAuth.signOut()],
    ['account:status', () => accountAuth.status()],
    ['account:start', () => accountAuth.start()],
    ['account:cancel', () => accountAuth.cancel()]
  ] as const)
    ipcMain.handle(channel, (event) => {
      if (!fromWindow(event.sender) || event.senderFrame !== window.webContents.mainFrame)
        throw new Error('Unavailable')
      return action()
    })
  window.once('closed', () => accountAuth.cancel())

  ipcMain.handle('onboarding:status', async (event) => {
    if (!fromWindow(event.sender) || event.senderFrame !== window.webContents.mainFrame)
      throw new Error('Unavailable')
    const credentials = await readCredentials()
    const active = credentials.active
    const connected =
      active?.kind === 'api'
        ? active.provider === 'openai' && !!credentials.apiKeys[active.provider]
        : active?.kind === 'chatgpt'
          ? !!credentials.chatgpt?.[active.clientId]
          : false
    return {
      connected,
      providerName: connected
        ? active?.kind === 'api'
          ? providerNames[active.provider]
          : 'ChatGPT'
        : null
    }
  })
  ipcMain.handle(
    'onboarding:verify-key',
    async (event, provider: unknown, value: unknown): Promise<VerifyResult> => {
      if (!fromWindow(event.sender) || event.senderFrame !== window.webContents.mainFrame)
        throw new Error('Unavailable')
      if (!isProvider(provider) || typeof value !== 'string')
        return { status: 'invalid', message: 'Enter a valid API key and try again.' }
      const key = value.trim()
      try {
        await readCredentials()
      } catch {
        return {
          status: 'unavailable',
          message: 'Secure storage is unavailable. The key was not sent or saved.'
        }
      }
      const result = await verifyProviderKey(provider, key)
      if (result.status !== 'connected') return result
      try {
        await updateCredentials((credentials) => {
          credentials.apiKeys[provider] = key
          credentials.active = { kind: 'api', provider }
        })
        return result
      } catch {
        return {
          status: 'unavailable',
          message: 'Secure storage is unavailable. The key was not saved.'
        }
      }
    }
  )
  ipcMain.handle('onboarding:provider-help', async (event, provider: unknown) => {
    if (
      !fromWindow(event.sender) ||
      event.senderFrame !== window.webContents.mainFrame ||
      (!isProvider(provider) &&
        provider !== 'anthropic' &&
        provider !== 'openrouter' &&
        provider !== 'gmail' &&
        provider !== 'outlook')
    )
      return
    await shell.openExternal(providerHelp[provider])
  })
  ipcMain.handle('onboarding:start-chatgpt', async (event) => {
    if (!fromWindow(event.sender) || event.senderFrame !== window.webContents.mainFrame)
      throw new Error('Unavailable')
    return chatgptAuth.start()
  })
  ipcMain.handle('onboarding:cancel-chatgpt', async (event) => {
    if (!fromWindow(event.sender) || event.senderFrame !== window.webContents.mainFrame)
      throw new Error('Unavailable')
    chatgptAuth.cancel()
  })
  window.on('closed', () => {
    chatgptAuth.cancel(false)
    if (handlerWindow !== window) return
    handlerWindow = null
    for (const channel of ipcChannels) ipcMain.removeHandler(channel)
  })
}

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
  registerOnboardingHandlers(mainWindow)
  registerOutreach(mainWindow)
  registerSpaces(mainWindow)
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

const hasLock = app.requestSingleInstanceLock()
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
