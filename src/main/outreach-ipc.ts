import { shell } from './platform'
import type { DesktopSession } from './session'
import * as workspace from './workspace'
import * as email from './email-service'
import { configureOAuthClient } from './oauth-config'
import { publicSource } from './outreach-domain'
import * as desk from './desk-service'
import { aiActive, onAiActivity } from './ai-activity'

export function registerOutreach(window: DesktopSession): void {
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
    window.handle(channel, async (...args: never[]) => {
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
  window.onClose(() => {
    desk.stopResearch()
    unsubscribeAi()
    email.cancelEmailConnection()
  })
}
