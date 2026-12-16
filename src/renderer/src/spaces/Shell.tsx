import { GiftIcon, CalendarCheckIcon } from '@phosphor-icons/react'
import { SpaceGlyph } from './SpaceIcon'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Glyph, type GlyphName } from './Glyph'
import { Avatar, Brand, Control } from './UI'
import { type Page } from './model'
import { useWorkspace } from './useWorkspace'

export function Shell({ children }: { children: ReactNode }): React.JSX.Element {
  const { data, route, space, go, running } = useWorkspace()
  const screen = useRef<HTMLDivElement>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [showSpaces, expandSpaces] = useState(true)
  const [showTools, expandTools] = useState(true)
  const important = space.people.filter(
    (p) => p.pendingDecision || (p.unread && p.stage !== 'Archived' && p.tags.includes('Interview'))
  )
  const [folded, fold] = useState('')
  const groupId = JSON.stringify([space.id, important.map((p) => p.id)])
  const showImportant = folded !== groupId
  const selectedSpace = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    selectedSpace.current?.scrollIntoView({ block: 'nearest' })
  }, [space.id, collapsed, showSpaces])
  useLayoutEffect(() => {
    if (
      document.querySelector('dialog[open]') ||
      !screen.current?.closest('[data-input="keyboard"]')
    )
      return
    const title = screen.current.querySelector<HTMLElement>('h1')
    if (title) {
      title.tabIndex = -1
      title.focus({ preventScroll: true })
    }
  }, [route])
  const [mobile, setMobile] = useState(false)
  const [compact, setCompact] = useState(() => matchMedia('(max-width: 980px)').matches)
  useEffect(() => {
    const query = matchMedia('(max-width: 980px)')
    function resize(): void {
      setCompact(query.matches)
      setMobile(false)
    }
    query.addEventListener('change', resize)
    return () => query.removeEventListener('change', resize)
  }, [])
  const expanded = compact ? mobile : !collapsed
  const global = ['Home', 'Profile', 'Settings', 'New Space'].includes(route.page)
  const unread = data.spaces
    .flatMap((s) => s.people)
    .filter((p) => p.unread && p.stage !== 'Archived').length
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (document.querySelector('dialog[open]')) return
      if (e.key === 'Escape') setMobile(false)
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [])
  function nav(
    page: Page,
    icon: GlyphName,
    count?: number,
    label = String(page)
  ): React.JSX.Element {
    return (
      <button
        className="ox-nav"
        aria-current={route.page === page ? 'page' : undefined}
        onClick={() => {
          go(page)
          setMobile(false)
        }}
      >
        <Glyph name={icon} size={19} />
        <span>{label}</span>
        {!!count && <small className="ox-nav-count">{count}</small>}
      </button>
    )
  }
  return (
    <div
      className="ox-layout"
      data-collapsed={collapsed || undefined}
      data-menu={mobile || undefined}
    >
      {mobile && (
        <button
          className="ox-shade"
          aria-label="Close navigation"
          onClick={() => setMobile(false)}
        />
      )}
      <aside className="ox-sidebar" id="workspace-nav" inert={collapsed && !mobile}>
        <Brand />
        <nav aria-label="Workspace">
          {nav('Home', 'home', unread)}
          <div className="ox-nav-group">
            <button
              className="ox-fold-label"
              aria-controls="space-list"
              aria-expanded={showSpaces}
              onClick={() => expandSpaces(!showSpaces)}
            >
              <span>Spaces</span>
              <span className="ox-fold-knob" aria-hidden="true" />
            </button>
            <Control
              icon="plus"
              size={17}
              label="Create a Space"
              onClick={() => {
                go('New Space')
                setMobile(false)
              }}
            />
          </div>
          <div className="ox-folders" id="space-list" hidden={!showSpaces}>
            {data.spaces.map((s) => (
              <button
                className="ox-nav ox-folder"
                key={s.id}
                title={s.name}
                ref={s.id === space.id ? selectedSpace : undefined}
                aria-pressed={!global && s.id === space.id}
                onClick={() => {
                  expandTools(true)
                  go({ page: 'Reach', space: s.id })
                  setMobile(false)
                }}
              >
                <SpaceGlyph space={s} />
                <span>{s.name}</span>
                {running?.spaceId === s.id ? (
                  <span aria-label="Searching" className="ox-busy" />
                ) : (
                  s.people.some((p) => p.unread) && <i className="ox-unread active" />
                )}
              </button>
            ))}
          </div>
          <div className="ox-nav-rule" />
          <div className="ox-nav-group ox-current-folder">
            <button
              className="ox-fold-label"
              aria-label={'Space tools · ' + space.name}
              aria-expanded={showTools}
              aria-controls="space-tools"
              onClick={() => expandTools(!showTools)}
            >
              <span title={space.name}>{space.name}</span>
              <span className="ox-fold-knob" aria-hidden="true" />
            </button>
          </div>
          <div className="ox-space-tools" id="space-tools" hidden={!showTools}>
            {nav('Reach', 'radar')}
            {nav('Contacts', 'contacts')}
            {nav('Drafts', 'edit', space.people.filter((p) => p.draft).length)}
            <div className="ox-inbox-nav" data-active={!!important.length}>
              {nav(
                'Inbox',
                'inbox',
                space.people.filter((p) => p.unread && p.stage !== 'Archived').length
              )}
              {!!important.length && (
                <button
                  type="button"
                  className="ox-fold-label"
                  aria-label="Important replies"
                  aria-expanded={showImportant}
                  aria-controls="important-replies"
                  onClick={() => fold(showImportant ? groupId : '')}
                >
                  <span className="ox-fold-knob" aria-hidden="true" />
                </button>
              )}
            </div>
            {!!important.length && (
              <div id="important-replies" className="ox-important" hidden={!showImportant}>
                {important.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      go({ page: 'Inbox', person: p.id })
                      setMobile(false)
                    }}
                    title={p.org}
                  >
                    {p.pendingDecision ? (
                      <GiftIcon weight="duotone" size={20} />
                    ) : (
                      <CalendarCheckIcon weight="duotone" size={20} />
                    )}
                    <span>
                      <strong>{p.pendingDecision ? 'Decision made' : 'Interview'}</strong>
                      <small>{p.name}</small>
                    </span>
                  </button>
                ))}
              </div>
            )}
            {nav('Sent', 'send')}
            {nav('Status', 'board')}
          </div>
        </nav>
        <footer>
          {nav('Settings', 'settings')}
          <button
            className="ox-current-user"
            onClick={() => {
              go('Profile')
              setMobile(false)
            }}
            aria-current={route.page === 'Profile' ? 'page' : undefined}
          >
            <Avatar name={data.profile.name} />
            <span>
              <strong>{data.profile.name}</strong>
              <small>Your profile</small>
            </span>
            <Glyph name="profileEdit" size={17} />
          </button>
        </footer>
      </aside>
      <section className="ox-shell">
        <header role="banner" className="ox-toolbar">
          <Control
            label="Toggle sidebar"
            aria-controls="workspace-nav"
            aria-expanded={expanded}
            title={expanded ? 'Hide sidebar' : 'Show sidebar'}
            icon={expanded ? 'collapse' : 'expand'}
            onClick={() => {
              if (compact) setMobile(!mobile)
              else setCollapsed(!collapsed)
            }}
          />
          <nav className="ox-crumb" aria-label="Breadcrumb">
            {!global && (
              <>
                <button title={space.name} onClick={() => go('Reach')}>
                  {space.name}
                </button>
                <i className="ox-crumb-divider" aria-hidden="true" />
              </>
            )}
            <span aria-current="page">{route.page}</span>
          </nav>
        </header>
        <div className="ox-screen" ref={screen} key={route.page + space.id + (route.batch || '')}>
          {children}
        </div>
      </section>
    </div>
  )
}
