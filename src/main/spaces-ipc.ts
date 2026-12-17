import { createHash } from 'node:crypto'
import { app, ipcMain, Menu, shell, type BrowserWindow } from 'electron'
import {
  configureAI,
  getProviders,
  generateDraft,
  cancelDrafting,
  cancelRouter,
  pauseModel,
  releaseAI
} from './spaces-ai'
import {
  cacheResults,
  clearReviews,
  deliverMail,
  prepareMail,
  readFile,
  readMail,
  readWorkspace,
  saveWorkspace,
  storeFile
} from './spaces-store'
import { withSpaceStore, reachRuntime } from './desk-service'
import { runReach } from './reach'
import { searchCareers } from './spaces-careers'
import { readDetails, verifyPublished, profileURL } from './spaces-profile'
import { onModelState, unloadModel } from './models/device'
import { DraftNeedsReview } from './draft-contract'
import { fetchRoutes } from './openrouter'
import { directoryAccess, sharedDirectory } from './spaces-directory'
import type {
  ReachCriteria,
  ReachOptions,
  ReachProgress,
  ReachEvent,
  ReachRow
} from '../preload/reach'
import type { SpacesApi } from '../preload/spaces'

export function registerSpaces(window: BrowserWindow): void {
  const channels: string[] = []
  function register<T extends unknown[], R>(
    name: string,
    run: (...args: T) => R,
    max = 65000
  ): void {
    const channel = 'spaces:' + name
    channels.push(channel)
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, async (event, ...args) => {
      if (
        window.isDestroyed() ||
        event.sender !== window.webContents ||
        event.senderFrame !== window.webContents.mainFrame
      )
        throw Error('Unavailable')
      if (name !== 'file' && JSON.stringify(args).length > max)
        throw Error('This request is too large.')
      try {
        return await run(...(args as T))
      } catch (err) {
        throw Error(err instanceof Error ? err.message : 'Unable to complete the request.')
      }
    })
  }
  const settingsAvailable = (enabled: boolean): void => {
    const item = Menu.getApplicationMenu()?.getMenuItemById('spaces-settings')
    if (item) item.enabled = enabled === true
  }
  register('settings-available', settingsAvailable)
  window.webContents.on('did-start-loading', () => settingsAvailable(false))
  window.on('closed', () => settingsAvailable(false))
  // Electron cancels the initial quit when beforeunload defers for a write.
  // On macOS, closing the window alone would leave the whole app running.
  let leaving: 'quit' | 'close' | undefined
  const quitting = (): void => {
    leaving = 'quit'
  }
  app.on('before-quit', quitting)
  window.on('close', () => {
    leaving ??= 'close'
  })
  register('after-save', (ready: boolean) => {
    const resume = leaving
    leaving = undefined
    if (ready !== true) return
    setImmediate(() => {
      if (window.isDestroyed()) return
      if (resume === 'quit') app.quit()
      else if (resume === 'close') window.close()
      else window.webContents.reload()
    })
  })
  register('load', async () => {
    const [saved, mail, ai] = await Promise.all([readWorkspace(), readMail(), getProviders()])
    return { saved, mail, ai, sharedDirectory: directoryAccess() }
  })
  register('save', saveWorkspace, 66_000_000)
  register('file', storeFile)
  register('read', readFile)
  register('provider', configureAI)
  register('providers', getProviders)
  register('router-routes', () => fetchRoutes())
  register('cancel-router', cancelRouter)
  register('pause-model', pauseModel)
  register('unload-model', unloadModel)
  const stopModels = onModelState((progress, loaded) => {
    if (!window.isDestroyed() && !window.webContents.isDestroyed())
      window.webContents.send('spaces:model-state', progress, loaded)
  })
  register('mail', readMail)
  register('prepare', prepareMail, 3_000_000)
  register('deliver', deliverMail)
  register(
    'generate',
    async (request: Parameters<SpacesApi['generate']>[0]) => {
      try {
        return await generateDraft(request)
      } catch (error) {
        const provider = request.selection?.provider
        // Only a rejected on-device result can be skipped within a batch.
        // Remote calls may have a quota or a cost. Stop on the first failure.
        if ((provider === 'local' || provider === 'apple') && error instanceof DraftNeedsReview)
          return { needsReview: error.message }
        throw error
      }
    },
    800000
  )
  register('details', readDetails)
  register('directory', sharedDirectory)
  const verify: SpacesApi['verify'] = async (who) => {
    const row = await verifyPublished(who)
    await withSpaceStore((store) => cacheResults(store, [row]))
    return row
  }
  register('verify', verify)
  const openProfile: SpacesApi['openProfile'] = async (value, who) => {
    if (typeof value !== 'string' || value.length > 1800 || /[\r\n\\]/.test(value))
      throw Error('Check the profile address.')
    const dest = new URL(/^https:\/\//i.test(value) ? value : 'https://' + value)
    if (dest.username || dest.password || dest.port || dest.protocol !== 'https:')
      throw Error('Use an HTTPS profile link.')
    if (
      /^(?:www\.)?linkedin\.com$/.test(dest.hostname) &&
      /^\/in\/[\w.-]+\/?$/.test(dest.pathname)
    ) {
      await shell.openExternal('https://www.linkedin.com' + dest.pathname)
      return
    }
    if (!who || who.website !== value) throw Error('Choose the original profile.')
    const url = profileURL({ ...who, website: dest.href })
    await shell.openExternal(url.href)
  }
  register('profile', openProfile)
  const openingKey = (url: string): string => createHash('sha256').update(url).digest('hex')
  register('opening', async (url: string) => {
    if (
      typeof url !== 'string' ||
      url.length > 2000 ||
      !(await withSpaceStore((store) => store.get('space-openings', openingKey(url)))) ||
      !/^https:\/\/[a-z0-9.-]+\//i.test(url)
    )
      throw Error('Refresh this job listing to reopen its source.')
    await shell.openExternal(url)
  })
  let active: AbortController | undefined
  register(
    'search',
    async (
      id: string,
      query: ReachCriteria,
      options: ReachOptions
    ): Promise<{ progress: ReachProgress; rows: ReachRow[] }> => {
      if (active && !active.signal.aborted) throw Error('Wait for the current search or stop it.')
      if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id))
        throw Error('Check the search fields.')
      const controller = new AbortController()
      active = controller
      // The reply to invoke can arrive before the last progress message. Include the
      // final verified rows as a catch-up so fast searches never drop results.
      const completed = new Map<string, ReachRow>()
      const receive = async (event: ReachEvent): Promise<void> => {
        controller.signal.throwIfAborted()
        if (event.rows?.length) {
          event = {
            ...event,
            rows: event.rows.map((row) => {
              const words = row.name
                .normalize('NFKC')
                .trim()
                .toLowerCase()
                .replace(/^(?:prof|dr|professor)\.?\s+/, '')
                .split(/\s+/)
              const key = JSON.stringify([
                words[0],
                words.length > 1 ? words.at(-1) : '',
                row.email.normalize('NFKC').trim().toLowerCase()
              ])
              const item = { ...row, fingerprint: createHash('sha256').update(key).digest('hex') }
              completed.set(row.email, item)
              return item
            })
          }
          await withSpaceStore((store) => cacheResults(store, event.rows!))
        }
        if (
          active === controller &&
          !window.isDestroyed() &&
          !controller.signal.aborted &&
          event.type !== 'done'
        )
          window.webContents.send('spaces:progress', id, event)
      }
      try {
        const result =
          query.goal === 'Job' || query.goal === 'Internship'
            ? await searchCareers(query, options, controller.signal, receive)
            : await runReach(
                await withSpaceStore(() => reachRuntime()),
                query,
                options,
                controller.signal,
                receive
              )
        if (result.openings?.length)
          await withSpaceStore((store) =>
            store.transaction(() => {
              for (const j of result.openings || [])
                store.put('space-openings', openingKey(j.url), true)
            })
          )
        return { progress: result, rows: [...completed.values()] }
      } finally {
        if (active === controller) active = undefined
      }
    },
    1_600_000
  )
  register('cancel', () => active?.abort())
  register('cancel-drafting', cancelDrafting)
  const release = (): void => {
    active?.abort()
    releaseAI()
    clearReviews()
  }
  window.webContents.on('did-start-navigation', release)
  window.once('closed', () => {
    stopModels()
    app.removeListener('before-quit', quitting)
    release()
    for (const channel of channels) ipcMain.removeHandler(channel)
  })
}
