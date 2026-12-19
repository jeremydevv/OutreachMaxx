import type { AuthEvent, OutreachMaxxApi } from './api'

export type DesktopListener = {
  listen(event: unknown, ...args: unknown[]): void
}['listen']
export interface DesktopTransport {
  invoke<T>(channel: string, ...args: unknown[]): Promise<T>
  on(channel: string, listener: DesktopListener): void
  removeListener(channel: string, listener: DesktopListener): void
}

export function createApi(ipcRenderer: DesktopTransport): OutreachMaxxApi {
  // AppKit fullscreen can hide the traffic lights without changing CSS display-mode.
  ipcRenderer.on('window:fullscreen', (_event, full: boolean) => {
    document.documentElement.toggleAttribute('data-native-fullscreen', full === true)
  })

  const api: OutreachMaxxApi = {
    spaces: {
      onSettings: (open) => {
        const listener = (): void => open()
        ipcRenderer.on('spaces:open-settings', listener)
        void ipcRenderer.invoke('spaces:settings-available', true).catch(() => {})
        return () => {
          ipcRenderer.removeListener('spaces:open-settings', listener)
          void ipcRenderer.invoke('spaces:settings-available', false).catch(() => {})
        }
      },
      openProfile: (url, who) => ipcRenderer.invoke('spaces:profile', url, who),
      openJob: (url) => ipcRenderer.invoke('spaces:opening', url),
      cancelDrafting: () => ipcRenderer.invoke('spaces:cancel-drafting'),
      afterSave: (ready) => ipcRenderer.invoke('spaces:after-save', ready),
      load: () => ipcRenderer.invoke('spaces:load'),
      save: (value) => ipcRenderer.invoke('spaces:save', value),
      storeFile: (bytes) => ipcRenderer.invoke('spaces:file', bytes),
      readFile: (id) => ipcRenderer.invoke('spaces:read', id),
      mail: () => ipcRenderer.invoke('spaces:mail'),
      provider: (change) => ipcRenderer.invoke('spaces:provider', change),
      providers: () => ipcRenderer.invoke('spaces:providers'),
      freeRoutes: () => ipcRenderer.invoke('spaces:free-routes'),
      cancelRouter: () => ipcRenderer.invoke('spaces:cancel-router'),
      pauseModel: () => ipcRenderer.invoke('spaces:pause-model'),
      unloadModel: () => ipcRenderer.invoke('spaces:unload-model'),
      onModelState: (receive) => {
        const listener = (
          _event: unknown,
          progress: import('./spaces').ModelTransfer | undefined,
          loaded?: string
        ): void => receive(progress, loaded)
        ipcRenderer.on('spaces:model-state', listener)
        return () => ipcRenderer.removeListener('spaces:model-state', listener)
      },
      generate: (input) => ipcRenderer.invoke('spaces:generate', input),
      prepare: (entries) => ipcRenderer.invoke('spaces:prepare', entries),
      deliver: (token) => ipcRenderer.invoke('spaces:deliver', token),
      details: (who) => ipcRenderer.invoke('spaces:details', who),
      directory: (input) => ipcRenderer.invoke('spaces:directory', input),
      verify: (who) => ipcRenderer.invoke('spaces:verify', who),
      stream: async (id, criteria, options, receive) => {
        const delivered = new Set<string>()
        const handler = (
          _event: unknown,
          run: string,
          event: import('./reach').ReachEvent
        ): void => {
          if (id === run) {
            for (const row of event.rows || []) delivered.add(row.email)
            receive(event)
          }
        }
        ipcRenderer.on('spaces:progress', handler)
        try {
          const result: {
            progress: import('./reach').ReachProgress
            rows: import('./reach').ReachRow[]
          } = await ipcRenderer.invoke('spaces:search', id, criteria, options)
          const missing = result.rows.filter((row) => !delivered.has(row.email))
          if (missing.length)
            receive({ type: 'contacts', rows: missing, progress: result.progress })
          return result.progress
        } finally {
          ipcRenderer.removeListener('spaces:progress', handler)
        }
      },
      cancel: () => ipcRenderer.invoke('spaces:cancel')
    },
    signOutAccount: () => ipcRenderer.invoke('account:signout'),
    getAccountStatus: () => ipcRenderer.invoke('account:status'),
    startAccountSignIn: () => ipcRenderer.invoke('account:start'),
    cancelAccountSignIn: () => ipcRenderer.invoke('account:cancel'),
    onAccountEvent: (callback) => {
      const listener = (_event: unknown, value: AuthEvent): void => callback(value)
      ipcRenderer.on('account:event', listener)
      return () => ipcRenderer.removeListener('account:event', listener)
    },
    getDraftVersions: (id) => ipcRenderer.invoke('desk:versions', id),
    getDesk: () => ipcRenderer.invoke('desk:get'),
    deskAction: (action) => ipcRenderer.invoke('desk:action', action),
    reviewDraft: (id, revision) => ipcRenderer.invoke('desk:review', id, revision),
    syncMail: () => ipcRenderer.invoke('desk:sync'),
    cancelWork: () => ipcRenderer.invoke('desk:cancel'),
    onDeskChanged: (callback) => {
      const listener = (): void => callback()
      ipcRenderer.on('desk:changed', listener)
      return () => ipcRenderer.removeListener('desk:changed', listener)
    },
    getAiActivity: () => ipcRenderer.invoke('desk:ai-active'),
    onAiActivity: (callback) => {
      const listener = (_event: unknown, active: boolean): void => callback(active)
      ipcRenderer.on('desk:ai-activity', listener)
      return () => ipcRenderer.removeListener('desk:ai-activity', listener)
    },
    getWorkspace: () => ipcRenderer.invoke('workspace:get'),
    saveSetup: (profile) => ipcRenderer.invoke('workspace:setup-progress', profile),
    saveProfile: (profile, complete) => ipcRenderer.invoke('workspace:profile', profile, complete),
    getEmailStatus: () => ipcRenderer.invoke('email:status'),
    configureEmail: (provider, registration) =>
      ipcRenderer.invoke('email:register', provider, registration),
    connectEmail: (provider) => ipcRenderer.invoke('email:connect', provider),
    cancelEmailConnection: () => ipcRenderer.invoke('email:cancel'),
    disconnectEmail: () => ipcRenderer.invoke('email:disconnect'),
    discoverProfessors: () => ipcRenderer.invoke('workspace:discover'),
    addProfessor: (input) => ipcRenderer.invoke('workspace:add', input),
    saveDraft: (input) => ipcRenderer.invoke('workspace:draft', input),
    sendDraft: (id, revision, from) => ipcRenderer.invoke('workspace:send', id, revision, from),
    openSource: (url) => ipcRenderer.invoke('workspace:source', url),
    getStatus: () => ipcRenderer.invoke('onboarding:status'),
    verifyAndSaveKey: (provider, key) => ipcRenderer.invoke('onboarding:verify-key', provider, key),
    startChatGPT: () => ipcRenderer.invoke('onboarding:start-chatgpt'),
    cancelChatGPT: () => ipcRenderer.invoke('onboarding:cancel-chatgpt'),
    openProviderHelp: (provider) => ipcRenderer.invoke('onboarding:provider-help', provider),
    onAuthEvent: (callback) => {
      const listener = (_event: unknown, value: AuthEvent): void => callback(value)
      ipcRenderer.on('onboarding:auth-event', listener)
      return () => ipcRenderer.removeListener('onboarding:auth-event', listener)
    }
  }

  return api
}
