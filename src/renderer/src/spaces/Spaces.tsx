import type { ReachEvent } from '../../../preload/reach'
import {
  researchQuery,
  continueResearch,
  matchResearch,
  knownKeys,
  knownAddresses
} from './publicResearch'
import './spaces.css'
import './connected.css'
import { connected, initialWorkspace, errorText } from './connected'
import { useConnected, type LiveSession } from './useConnected'
import { Setup } from './Setup'
import { Profile } from './Profile'
import { Settings } from './Settings'
import { Status } from './Status'
import { Mail } from './Mail'
import { Contacts } from './Contacts'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { Reach } from './Reach'
import { CreateSpace } from './SpaceForm'
import { Home } from './Home'
import { Shell } from './Shell'
import { Context, type Review, type Feedback, type SearchRun } from './useWorkspace'
import {
  count,
  filterLabels,
  type Batch,
  type Destination,
  type Space,
  type Workspace
} from './model'
import { Control } from './UI'

function updateOne(data: Workspace, id: string, edit: (s: Space) => Space): Workspace {
  return { ...data, spaces: data.spaces.map((s) => (s.id === id ? edit(s) : s)) }
}
interface NoticeProps {
  feedback?: Feedback
  visible: boolean
  hide: () => void
}
// Native modal dialogs make every sibling inert. Follow their actual open
// state so a notice and its action are always in the same keyboard scope.
function noticeHost(): HTMLElement | null {
  const dialogs = document.querySelectorAll<HTMLDialogElement>('.spaces-app dialog.ox-modal[open]')
  const active =
    document.activeElement?.closest('dialog.ox-modal[open]') ?? dialogs[dialogs.length - 1]
  return active?.querySelector<HTMLElement>(':scope > .ox-modal-inner > .ox-modal-notice') ?? null
}
function watchDialogs(change: () => void): () => void {
  const observer = new MutationObserver(change)
  observer.observe(document.body, { childList: true, subtree: true, attributeFilter: ['open'] })
  return () => observer.disconnect()
}
function ActionableNotice(props: NoticeProps): React.JSX.Element {
  const host = useSyncExternalStore(watchDialogs, noticeHost)
  const content = <NoticeBody {...props} />
  return host ? createPortal(content, host) : content
}
function Notice(props: NoticeProps): React.JSX.Element {
  return props.visible && props.feedback?.action ? (
    <ActionableNotice {...props} />
  ) : (
    <NoticeBody {...props} />
  )
}
function NoticeBody({ feedback, visible, hide }: NoticeProps): React.JSX.Element {
  const [hover, setHover] = useState(false)
  const [focus, setFocus] = useState(false)
  useEffect(() => {
    if (!visible || !feedback || hover || focus) return
    const duration = feedback.action ? 7000 : 3500
    let timer: ReturnType<typeof setTimeout>
    function resume(): void {
      clearTimeout(timer)
      if (!document.hidden) timer = setTimeout(hide, duration)
    }
    resume()
    document.addEventListener('visibilitychange', resume)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [visible, feedback, hover, focus, hide])
  return (
    <div
      className="ox-toast"
      data-show={visible}
      role="status"
      aria-atomic="true"
      inert={!visible}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      onFocus={() => setFocus(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocus(false)
      }}
    >
      {feedback && (
        <>
          <span>{feedback.text}</span>
          {feedback.action && (
            <button
              onClick={() => {
                hide()
                feedback.run?.()
              }}
            >
              {feedback.action}
            </button>
          )}
          <Control icon="close" label="Dismiss" size={16} onClick={hide} />
        </>
      )}
    </div>
  )
}

export function Spaces(): React.JSX.Element {
  const api = connected()
  const [session, ready] = useState<LiveSession>()
  const [problem, fail] = useState('')
  const [attempt, tryAgain] = useState(0)
  useEffect(() => {
    if (!api?.load) return
    let valid = true
    void api
      .load()
      .then(async (snapshot) => {
        const data = await initialWorkspace(snapshot, api)
        if (valid)
          ready({
            ...data,
            revision: snapshot.saved?.revision || 0,
            mail: snapshot.mail,
            ai: snapshot.ai,
            sharedDirectory: snapshot.sharedDirectory
          })
      })
      .catch((err) => {
        if (valid) fail(errorText(err))
      })
    return () => {
      valid = false
    }
  }, [api, attempt])
  if (!api?.load)
    return (
      <main className="ox-loading">
        <h1>Couldn’t connect to the desktop app</h1>
        <p role="alert">Reload the window to open your workspace.</p>
        <button onClick={() => window.location.reload()}>Reload</button>
      </main>
    )
  if (!session)
    return (
      <main className="ox-loading">
        <h1>{problem ? 'Couldn’t open Spaces' : 'Opening Spaces…'}</h1>
        {problem && (
          <>
            <p role="alert">{problem}</p>
            <button
              onClick={() => {
                fail('')
                tryAgain(attempt + 1)
              }}
            >
              Try again
            </button>
          </>
        )}
      </main>
    )
  return <WorkspaceView session={session} />
}
function WorkspaceView({ session }: { session: LiveSession }): React.JSX.Element {
  const [data, update] = useState<Workspace>(session.data)
  const [route, navigate] = useState<Destination>({ page: 'Home' })
  const [feedback, setFeedback] = useState<Feedback>()
  const [visible, setVisible] = useState(false)
  const notify = useCallback((note?: Feedback) => {
    if (note) setFeedback(note)
    setVisible(!!note)
  }, [])
  const hide = useCallback(() => setVisible(false), [])
  const [running, setRunning] = useState<SearchRun>()
  const [firstRun, setFirstRun] = useState(session.fresh)
  const [showSetup, setSetup] = useState(firstRun)
  const [systemDark, setSystemDark] = useState(
    () => matchMedia('(prefers-color-scheme: dark)').matches
  )
  const theme =
    data.prefs.theme === 'Dark' || (data.prefs.theme === 'System' && systemDark) ? 'dark' : 'light'
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const change = (): void => setSystemDark(media.matches)
    media.addEventListener('change', change)
    return () => media.removeEventListener('change', change)
  }, [])
  const space = data.spaces.find((s) => s.id === route.space) || data.spaces[0]
  const app = useRef<HTMLDivElement>(null)
  const visibleBatch = useRef<string | undefined>(undefined)
  const go: Review['go'] = useCallback(
    (target) => {
      notify(undefined)
      const to = typeof target === 'string' ? { page: target } : target
      visibleBatch.current = to.page === 'Contacts' ? to.batch : undefined
      navigate((prev) => ({ ...to, space: to.space || prev.space }))
    },
    [notify]
  )
  useEffect(() => {
    if (showSetup) return
    return connected()?.onSettings(() => {
      if (document.querySelector('dialog[open]')) return
      go('Settings')
    })
  }, [showSetup, go])
  const live = useConnected(session, data, update, firstRun, go, notify)
  const change: Review['change'] = (fn) => update((old) => updateOne(old, space.id, fn))
  const patch: Review['patch'] = (id, props) =>
    change((s) => ({ ...s, people: s.people.map((p) => (p.id === id ? { ...p, ...props } : p)) }))
  const activeDirectory = useRef<string | undefined>(undefined)
  const search: Review['search'] = (filters, size, mode, continuation) => {
    if (running) {
      go({ page: 'Contacts', space: running.spaceId, batch: running.batchId })
      return
    }
    const directory = connected()
    if (!directory) {
      notify({ text: 'Directory search is unavailable. Reopen OutreachMaxx to try again.' })
      return
    }
    const prior = space.batches.find((b) => b.id === continuation?.appendTo)
    const initial = prior ? space.people.filter((p) => p.batchId === prior.id).length : 0
    // Cancelled streams can settle after Resume. Keep request identity separate
    // from the stable saved batch and its selection, notes and review state.
    const requestId = crypto.randomUUID()
    const id = prior?.id ?? requestId
    const query = continuation?.criteria ?? {
      ...researchQuery(space, filters),
      goal: space.goal
    }
    const batch: Batch = {
      criteria: query,
      id,
      filters,
      size,
      mode,
      publicSearch: true,
      name: filterLabels(filters).join(' · ') || space.topics,
      date: prior?.date ?? Date.now(),
      progress: prior?.progress,
      seen: prior?.seen
    }
    const updateBatch = (fields: Partial<Batch>): void =>
      change((s) => ({
        ...s,
        batches: s.batches.map((b) => (b.id === id && !b.stopped ? { ...b, ...fields } : b))
      }))
    change((s) =>
      prior
        ? { ...s, batches: s.batches.map((b) => (b.id === id ? batch : b)) }
        : {
            ...s,
            size,
            mode,
            pending: continuation?.criteria ? s.pending : undefined,
            batches: [batch, ...s.batches]
          }
    )
    setRunning({
      spaceId: space.id,
      batchId: id,
      initial,
      total: 0,
      seen: 0
    })
    if (route.page !== 'Contacts' || route.batch !== id)
      go({ page: 'Contacts', space: space.id, batch: id })
    const issue = Object.values(query).some((v) => typeof v === 'string' && /[@\n\r]|:\/\//.test(v))
      ? 'Remove addresses and links from the search fields.'
      : filters.organization.split(',').length > 3
        ? 'Choose up to three institutions for each directory search.'
        : ''
    function failed(error: string): void {
      updateBatch({ error })
      setRunning((previous) => (previous?.batchId === id ? undefined : previous))
    }
    if (issue) {
      failed(issue)
      return
    }
    activeDirectory.current = requestId
    const stream = directory.stream
    const receive = (event: ReachEvent): void => {
      if (activeDirectory.current !== requestId) return
      const { rows, progress } = event
      update((old) =>
        updateOne(old, space.id, (s) => {
          const current = s.batches.find((b) => b.id === id)
          if (!current || current.stopped) return s
          const remaining = Math.max(
            0,
            size + initial - s.people.filter((p) => p.batchId === id).length
          )
          const incoming = rows?.length
            ? matchResearch(rows, s, old.spaces, filters, mode)
                .matches.slice(0, remaining)
                .map((p) => ({ ...p, batchId: id }))
            : []
          return {
            ...s,
            people: incoming.length ? [...s.people, ...incoming] : s.people,
            batches: s.batches.map((b) =>
              b.id === id
                ? {
                    ...b,
                    progress: continueResearch(prior?.progress, progress),
                    seen: progress.skipped
                  }
                : b
            )
          }
        })
      )
    }
    void (async () => {
      try {
        const seen = await knownAddresses(
          filters.newOnly ? data.spaces.flatMap((s) => s.people) : space.people
        )
        if (activeDirectory.current !== requestId) return
        const seenOpenings =
          live && space.goal !== 'Research' && !continuation?.refresh
            ? await knownKeys(
                [
                  ...new Set(
                    space.batches
                      .filter((b) => JSON.stringify(b.criteria) === JSON.stringify(query))
                      .flatMap(
                        (b) => b.progress?.openings?.map((j) => j.url.trim().toLowerCase()) || []
                      )
                  )
                ].slice(0, 10000)
              )
            : undefined
        if (activeDirectory.current !== requestId) return
        const result = await stream(
          requestId,
          query,
          {
            limit: size,
            seen,
            seenOpenings,
            perOrg: filters.perOrg,
            minScore: filters.minScore,
            exclude: filters.exclude,
            deeper: continuation?.deeper,
            refresh: continuation?.refresh
          },
          receive
        )
        if (activeDirectory.current !== requestId) return
        receive({ type: 'done', progress: result })
        if (result.stage === 'partial')
          updateBatch({
            error: 'A source could not finish. The contacts already found are saved.'
          })
        setRunning((prev) => (prev?.batchId === id ? undefined : prev))
        if (visibleBatch.current !== id)
          notify({
            text:
              result.stage === 'partial'
                ? 'Search incomplete'
                : count(result.found, 'new contact') + ' found',
            action: 'View batch',
            run: () => go({ page: 'Contacts', space: space.id, batch: id })
          })
      } catch {
        if (activeDirectory.current === requestId)
          failed('The directory search ended early. Try again to find more contacts.')
      } finally {
        if (activeDirectory.current === requestId) activeDirectory.current = undefined
      }
    })()
  }
  function stop(): void {
    if (!running) return
    activeDirectory.current = undefined
    void connected()
      ?.cancel()
      .catch(() => undefined)
    update((old) =>
      updateOne(old, running.spaceId, (s) => ({
        ...s,
        batches: s.batches.map((b) => (b.id === running.batchId ? { ...b, stopped: true } : b))
      }))
    )
    setRunning(undefined)
    if (route.batch !== running.batchId) notify({ text: 'Search stopped. Results saved.' })
  }
  const value: Review = {
    live,
    data,
    space,
    route,
    go,
    update,
    change,
    patch,
    notify,
    search,
    running,
    stop
  }
  return (
    <Context.Provider value={value}>
      <div
        className="spaces-app"
        data-theme={theme}
        data-compact={!!data.prefs.compact}
        data-live-busy={live ? !!running || !!live.drafting || live.saving : undefined}
        ref={app}
        onKeyDownCapture={() => {
          if (app.current) app.current.dataset.input = 'keyboard'
        }}
        onPointerDownCapture={() => {
          if (app.current) app.current.dataset.input = 'pointer'
        }}
      >
        {showSetup ? (
          <Setup
            fresh={firstRun}
            exit={() => {
              setSetup(false)
              setFirstRun(false)
            }}
          />
        ) : (
          <Shell>
            {route.page === 'Home' ? (
              <Home />
            ) : route.page === 'Status' ? (
              <Status />
            ) : ['Drafts', 'Sent', 'Inbox'].includes(route.page) ? (
              <Mail key={route.person} />
            ) : route.page === 'Contacts' ? (
              <Contacts key={route.person} />
            ) : route.page === 'Reach' ? (
              <Reach />
            ) : route.page === 'New Space' ? (
              <CreateSpace />
            ) : route.page === 'Profile' ? (
              <Profile />
            ) : (
              <Settings />
            )}
          </Shell>
        )}
        {live?.saveError && (
          <div className="ox-live-alert" role="alert">
            <span>Unsaved · {live.saveError}</span>
            <button onClick={live.retry}>Retry save</button>
          </div>
        )}
        {live?.drafting && (
          <div className="ox-live-alert" role="status">
            <span>
              Drafting for {live.drafting.label} · {live.drafting.done + 1} of {live.drafting.total}
            </span>
            <button onClick={live.stopDraft}>Stop</button>
          </div>
        )}
        <Notice feedback={feedback} visible={visible} hide={hide} />
      </div>
    </Context.Provider>
  )
}
