import { ipcMain, shell, type BrowserWindow } from 'electron'
import * as workspace from './workspace'
import * as email from './email-service'
import { configureOAuthClient } from './oauth-config'
import { publicSource } from './outreach-domain'
import * as desk from './desk-service'
import { aiActive, onAiActivity } from './ai-activity'

export function registerOutreach(window: BrowserWindow): void {
  const handlers: Record<string, (...args: never[]) => unknown> = {
    'desk:get': desk.getDesk,
    'desk:ai-active': aiActive,
    'desk:versions': desk.getDraftVersions,
    'desk:action': desk.performAction,
    'desk:review': desk.reviewDraft,
    'desk:sync': desk.syncMail,
    'desk:cancel': desk.cancelWork,
    'workspace:get': workspace.getWorkspace,
    'workspace:profile': workspace.saveProfile,
    'workspace:setup-progress': workspace.saveSetup,
    'workspace:discover': workspace.discoverProfessors,
    'workspace:add': workspace.addProfessor,
    'workspace:draft': workspace.saveDraft,
    'workspace:send': () => {
      throw new Error('Use the approval queue to review and send the exact email.')
    },
    'email:status': email.getEmailStatus,
    'email:register': configureOAuthClient,
    'email:connect': email.connectEmail,
    'email:cancel': email.cancelEmailConnection,
    'email:disconnect': email.disconnectEmail,
    'workspace:source': (url: string) => shell.openExternal(publicSource(url))
  }
  for (const [channel, fn] of Object.entries(handlers)) {
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, async (event, ...args) => {
      if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame)
        throw new Error('Unavailable')
      if (JSON.stringify(args).length > 60000) throw new Error('This request is too large.')
      try {
        return await fn(...(args as never[]))
      } catch (error) {
        throw new Error(
          error instanceof Error ? error.message : 'The action did not finish. Try again.'
        )
      }
    })
  }
  desk.onDeskChange(() => {
    if (!window.isDestroyed()) window.webContents.send('desk:changed')
  })
  const unsubscribeAi = onAiActivity((active) => {
    if (!window.isDestroyed()) window.webContents.send('desk:ai-activity', active)
  })
  window.on('closed', () => {
    desk.stopResearch()
    unsubscribeAi()
    email.cancelEmailConnection()
    for (const channel of Object.keys(handlers)) ipcMain.removeHandler(channel)
  })
}
