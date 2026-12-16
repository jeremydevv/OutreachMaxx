import { useEffect, useRef, useState, useCallback, type Dispatch, type SetStateAction } from 'react'
import type { DirectoryAccess, ProviderInfo, SpaceMail } from '../../../preload/spaces'
import type { Workspace, Contact, Space, Draft } from './model'
import {
  connected,
  ContactDraftIssue,
  errorText,
  encodeWorkspace,
  makePersonalDraft,
  priorDrafts,
  writingRevision,
  providerSettings,
  reconcile
} from './connected'
import type { Review } from './useWorkspace'

export interface LiveSession {
  data: Workspace
  fresh: boolean
  revision: number
  mail: SpaceMail
  ai: ProviderInfo
  sharedDirectory?: DirectoryAccess
}
type DraftTask = { total: number; done: number; label: string }
export interface LiveControls {
  mail: SpaceMail
  ai: ProviderInfo
  sharedDirectory?: DirectoryAccess
  localPending?: string
  modelError?: { id: string; message: string }
  setModel: (id: string, remove?: boolean) => Promise<boolean>
  refresh: (mail?: SpaceMail) => Promise<void>
  setAI: (info: ProviderInfo) => void
  compose: (people: Contact[], space: Space, mode?: 'manual') => Promise<void>
  drafting?: DraftTask
  stopDraft: () => void
  saving: boolean
  saveError: string
  retry: () => void
  flush: () => Promise<void>
}

export function useConnected(
  session: LiveSession | undefined,
  data: Workspace,
  update: Dispatch<SetStateAction<Workspace>>,
  firstRun: boolean,
  go: Review['go'],
  notify: Review['notify']
): LiveControls | undefined {
  const api = connected()
  const latest = useRef(data)
  useEffect(() => {
    latest.current = data
  }, [data])
  const [mail, setMail] = useState(session?.mail)
  const [ai, setProviders] = useState(session?.ai)
  const [localPending, pending] = useState<string>()
  const [modelError, reportModelError] = useState<LiveControls['modelError']>()
  useEffect(
    () =>
      api?.onModelState((transfer, loaded) => {
        setProviders((old) => (old ? { ...old, device: { ...old.device, transfer, loaded } } : old))
      }),
    [api]
  )
  const [drafting, setDrafting] = useState<DraftTask>()
  const [saving, setSaving] = useState(false)
  const [saveError, setError] = useState('')
  const revision = useRef(session?.revision ?? 0)
  const job = useRef<AbortController | undefined>(undefined)
  const dirty = useRef<Workspace | undefined>(undefined)
  const writes = useRef<Promise<void> | undefined>(undefined)
  const serial = useRef(0)
  const invalidateMail = useCallback(() => {
    serial.current += 1
  }, [])
  const [savedData, markSaved] = useState<Workspace>()
  const setAI = useCallback(
    (info: ProviderInfo) => {
      setProviders(info)
      update((old) => ({ ...old, prefs: { ...old.prefs, ...providerSettings(info) } }))
    },
    [update]
  )
  async function setModel(id: string, remove = false): Promise<boolean> {
    if (!api || localPending || job.current) return false
    const download = ai?.device.models.find((m) => m.id === id)?.installed === false
    pending(id)
    reportModelError(undefined)
    try {
      const next = await api.provider(
        remove
          ? { action: 'delete-model', model: id }
          : {
              action: 'connect',
              provider: 'local',
              model: id,
              download
            }
      )
      setAI(next)
      const name = next.device.models.find((m) => m.id === id)?.name || 'Model'
      if (remove || download)
        notify({ text: remove ? name + ' removed' : name + ' is ready for drafting' })
      return true
    } catch (error) {
      const message = errorText(error)
      if (!message.includes('paused')) reportModelError({ id, message })
      notify({ text: message })
      await api
        .providers()
        .then(setAI)
        .catch(() => undefined)
      return false
    } finally {
      pending(undefined)
    }
  }
  const refresh = useCallback(
    async (snapshot?: SpaceMail) => {
      if (!api) return
      const n = ++serial.current
      const m = snapshot || (await api.mail())
      if (n !== serial.current) return
      setMail(m)
      update((old) => reconcile(old, m))
    },
    [api, update]
  )
  const flush = useCallback(async (): Promise<void> => {
    if (!api) return
    if (writes.current) return writes.current
    if (!dirty.current) return
    setSaving(true)
    const write = async (): Promise<void> => {
      try {
        while (dirty.current) {
          const value: Workspace = dirty.current
          const stored = await encodeWorkspace(value, revision.current, api)
          revision.current = await api.save(stored)
          markSaved(value)
          if (dirty.current === value) dirty.current = undefined
        }
        setError('')
      } catch (err) {
        setError(errorText(err))
        throw err
      } finally {
        setSaving(false)
        writes.current = undefined
      }
    }
    writes.current = write()
    return writes.current
  }, [api])
  const retry = useCallback(() => {
    void flush().catch(() => undefined)
  }, [flush])
  useEffect(() => {
    if (!session || firstRun) return
    dirty.current = data
    const t = setTimeout(retry, 140)
    return () => clearTimeout(t)
  }, [data, firstRun, retry, session])
  useEffect(() => {
    if (!api) return
    let finishing = false
    const before = (e: BeforeUnloadEvent): void => {
      if (!dirty.current && !writes.current && !job.current) return
      e.preventDefault()
      e.returnValue = true
      if (finishing) return
      if (job.current) {
        void api.afterSave(false)
        notify({ text: 'Stop drafting before closing.' })
        return
      }
      finishing = true
      void flush()
        .then(() => api.afterSave(!dirty.current && !writes.current && !job.current))
        .catch(() => {
          void api.afterSave(false)
          notify({ text: 'Could not save changes. Try saving again before closing.' })
        })
        .finally(() => {
          finishing = false
        })
    }
    window.addEventListener('beforeunload', before)
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = window.outreachmaxx!.onDeskChanged(() => {
      clearTimeout(timer)
      timer = setTimeout(() => void refresh().catch((e) => notify({ text: errorText(e) })), 180)
    })
    return () => {
      if (dirty.current) retry()
      window.removeEventListener('beforeunload', before)
      stop()
      clearTimeout(timer)
      invalidateMail()
      job.current?.abort()
    }
  }, [api, refresh, notify, retry, flush, invalidateMail])
  if (!api || !mail || !ai) return
  async function compose(people: Contact[], space: Space, mode?: 'manual'): Promise<void> {
    if (!api || job.current || !people.length) return
    const controller = new AbortController()
    job.current = controller
    const previous = priorDrafts(data)
    const finished: string[] = []
    const review: string[] = []
    let stopped = ''
    try {
      for (const p of people) {
        controller.signal.throwIfAborted()
        if (p.draft || p.messages.length) continue
        setDrafting({ total: people.length, done: finished.length + review.length, label: p.name })
        const origin = writingRevision(p, space, data)
        const stillMatches = (current: Workspace): boolean => {
          const now = current.spaces.find((s) => s.id === space.id)
          const person = now?.people.find((c) => c.id === p.id)
          return !!now && !!person && writingRevision(person, now, current) === origin
        }
        if (!stillMatches(latest.current))
          throw Error('The contact or profile changed. Check the details and try again.')
        let draft: Draft | undefined
        let draftIssue: string | undefined
        try {
          draft = await makePersonalDraft(
            api,
            p,
            space,
            data,
            previous,
            mode === 'manual' ? undefined : ai?.selected
          )
        } catch (err) {
          if (!(err instanceof ContactDraftIssue)) throw err
          draftIssue = err.message
        }
        controller.signal.throwIfAborted()
        if (!stillMatches(latest.current))
          throw Error('The contact or profile changed. Check the details and try again.')
        if (draft) {
          previous.push(draft.body)
          finished.push(p.id)
        } else review.push(p.id)
        update((old) =>
          !stillMatches(old)
            ? old
            : {
                ...old,
                spaces: old.spaces.map((s) =>
                  s.id !== space.id
                    ? s
                    : {
                        ...s,
                        people: s.people.map((c) =>
                          c.id !== p.id || c.draft || c.messages.length || c.email !== p.email
                            ? c
                            : { ...c, draft, draftIssue, decision: 'Ready' }
                        )
                      }
                )
              }
        )
      }
    } catch (err) {
      stopped = controller.signal.aborted ? 'Drafting stopped.' : errorText(err)
    } finally {
      job.current = undefined
      setDrafting(undefined)
    }
    if (finished.length)
      go({ page: 'Drafts', space: space.id, person: finished[0], selection: finished })
    const done = finished.length === 1 ? '1 draft ready' : finished.length + ' drafts ready'
    if (review.length) {
      const issues =
        review.length === 1
          ? '1 contact needs attention'
          : review.length + ' contacts need attention'
      notify({
        text: [stopped, finished.length ? done : '', issues].filter(Boolean).join(' · '),
        action: review.length === 1 ? 'Review contact' : 'Review contacts',
        run: () =>
          go({
            page: 'Contacts',
            space: space.id,
            person: review.length === 1 ? review[0] : undefined,
            selection: review
          })
      })
    } else if (stopped) notify({ text: stopped + (finished.length ? ' ' + done + '.' : '') })
  }
  return {
    mail,
    ai,
    sharedDirectory: session?.sharedDirectory,
    localPending,
    modelError,
    setModel,
    refresh,
    setAI,
    compose,
    drafting,
    stopDraft: () => {
      job.current?.abort()
      void api.cancelDrafting()
    },
    saving: saving || (!firstRun && data !== savedData && !saveError),
    saveError,
    retry,
    flush
  }
}
