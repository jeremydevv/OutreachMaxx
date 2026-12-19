import './desktop.css'
import { workspaceTransfer } from '../../preload/workspace-change'
import type { StoredSpace, SpaceSnapshot } from '../../preload/spaces'
import { Channel, invoke } from '@tauri-apps/api/core'
import { createApi, type DesktopListener, type DesktopTransport } from '../../preload/create-api'

type Message = { event: string; args: unknown[] }
const listeners = new Map<string, Set<DesktopListener>>()

function encode(bytes: Uint8Array): string {
  if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw Error('Choose a file up to 10 MB.')
  // Chunks are multiples of three so base64 padding occurs only at the end.
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += 24576)
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))))
  return chunks.join('')
}
function decode(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

// One immutable acknowledged snapshot per open renderer. Failed or stale
// saves cannot advance the base used for the next change.
let base: Pick<StoredSpace, 'revision' | 'json'> | undefined
function acknowledged(value: Pick<StoredSpace, 'revision' | 'json'> | undefined): void {
  if (!value || (base && value.revision < base.revision)) return
  base = value.json.length < 128 * 1024 ? undefined : { revision: value.revision, json: value.json }
}

let binary = true
async function transfer<T>(method: string, payload: string): Promise<T> {
  if (
    binary &&
    payload.length > 64 * 1024 &&
    (method === 'spaces:save' || method === 'spaces:file')
  ) {
    try {
      return await invoke<T>('data_request', new TextEncoder().encode(payload), {
        headers: { 'x-outreach-data': method === 'spaces:save' ? 'save' : 'file' }
      })
    } catch (error) {
      // Only fall back when the host explicitly rejected the frame before
      // dispatch. A worker failure or an ambiguous result is never retried.
      if (error !== 'Binary transfer unavailable.') throw error
      binary = false
    }
  }
  return invoke<T>('request', { method, payload })
}

async function request<T>(method: string, ...args: unknown[]): Promise<T> {
  if (method === 'spaces:file') args[0] = encode(args[0] as Uint8Array)
  const save = method === 'spaces:save' ? (args[0] as StoredSpace) : undefined
  const savedJson = save?.json
  if (save) args[0] = workspaceTransfer(base, save)
  try {
    const value = await transfer<T>(method, JSON.stringify(args))
    if (method === 'spaces:load') acknowledged((value as SpaceSnapshot).saved)
    if (savedJson !== undefined && typeof value === 'number')
      acknowledged({ revision: value, json: savedJson })
    return method === 'spaces:read' ? (decode(value as string) as T) : value
  } catch (error) {
    throw Error(typeof error === 'string' ? error : 'The desktop action could not finish.')
  }
}

const transport: DesktopTransport = {
  invoke: request,
  on(channel, callback) {
    const group = listeners.get(channel) ?? new Set()
    group.add(callback)
    listeners.set(channel, group)
  },
  removeListener(channel, callback) {
    listeners.get(channel)?.delete(callback)
  }
}

function action(name: string): void {
  void invoke('window_action', { action: name }).catch(() => {})
}

let maximizeButton: HTMLButtonElement | undefined

function receive({ event, args }: Message): void {
  if (event === 'window:zoom') {
    const scale = Number(args[0])
    if (Number.isFinite(scale) && scale > 0)
      document.documentElement.style.setProperty('--desktop-zoom', String(scale))
    return
  }
  if (event === 'window:maximized') {
    // Follow system snaps, double clicks and keyboard shortcuts as well as
    // our own caption buttons. The native host decides whether to restore.
    const maximized = args[0] === true
    if (maximizeButton) {
      maximizeButton.setAttribute('aria-label', maximized ? 'Restore' : 'Maximize')
      maximizeButton.textContent = maximized ? '\uE923' : '\uE922'
    }
    return
  }
  if (event === 'window:closing') {
    // Run exactly the same async flush and "stop drafting" guards as the
    // reference build. A veto resumes only through spaces.afterSave(true).
    if (window.dispatchEvent(new Event('beforeunload', { cancelable: true }))) action('saved')
    return
  }
  if (event === 'spaces:model-state') args = args.map((v) => v ?? undefined)
  for (const listener of listeners.get(event) || []) listener(undefined, ...args)
}

function installWindowControls(): void {
  if (navigator.platform.startsWith('Mac')) {
    const probe = document.createElement('div')
    probe.style.cssText =
      'position:fixed;left:-100px;width:50px;height:50px;overflow:scroll;visibility:hidden'
    document.body.append(probe)
    const update = (): void => {
      document.documentElement.toggleAttribute(
        'data-desktop-scrollbars',
        probe.offsetWidth - probe.clientWidth > 15
      )
    }
    new ResizeObserver(update).observe(probe)
    update()
  }
  if (navigator.platform.startsWith('Linux')) {
    const line = document.createElement('div')
    line.style.cssText = 'position:fixed;visibility:hidden;font:14px/20.5px sans-serif'
    line.textContent = 'M'
    document.body.append(line)
    document.documentElement.toggleAttribute(
      'data-whole-lines',
      line.getBoundingClientRect().height === 20
    )
    line.remove()
  }
  // WebKit does not implement Chromium's -webkit-app-region.
  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || e.defaultPrevented || !(e.target instanceof Element)) return
    if (
      e.target.closest(
        'button, a, input, select, textarea, [contenteditable], [role=button], [draggable=true]'
      )
    )
      return
    if (
      !e.target.closest('.ox-brand, .ox-toolbar, .ox-setup-header') &&
      !(e.clientY <= 48 && e.target.closest('.account-entry, .ox-loading'))
    )
      return
    e.preventDefault()
    action(e.detail === 2 ? 'maximize' : 'drag')
  })
  // WebKit can consider a field behind the sticky Save/Cancel row visible.
  // Keep the entire field and its focus ring in the usable part of the drawer.
  const revealField = (event: Event): void => {
    const input = event.target
    if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) return
    const drawer = input.closest('.ox-drawer-scroll')
    const footer = drawer?.querySelector('.ox-person-form-foot')
    // Leave the same 14-point field spacing above the sticky action bar
    // that the form uses between fields. A hidden WebKit view doesn't fire
    // focusin until activation, so also check when typing starts.
    if (footer && input.getBoundingClientRect().bottom + 14 > footer.getBoundingClientRect().top)
      input.scrollIntoView({ block: 'center', behavior: 'instant' })
  }
  document.addEventListener('focusin', revealField)
  document.addEventListener('input', revealField)
  // Prevent native WebKit navigation/reload from discarding an unflushed edit.
  window.addEventListener('keydown', (e) => {
    if (e.code === 'F5' || ((e.metaKey || e.ctrlKey) && e.code === 'KeyR')) e.preventDefault()
    // Also handle shifted +, keypad keys and the hidden Windows menu. The
    // desktop menu consumes its own accelerators before the webview sees them.
    if (e.defaultPrevented || e.altKey || e.isComposing) return
    const mac = navigator.platform.startsWith('Mac')
    if (!mac && e.key === 'F11' && !e.ctrlKey && !e.shiftKey && !e.metaKey) {
      e.preventDefault()
      if (!e.repeat) action('fullscreen')
    }
    if (mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey) return
    const hiddenMenu =
      navigator.platform.startsWith('Win') ||
      document.documentElement.hasAttribute('data-native-fullscreen')
    if (!mac && hiddenMenu && !e.shiftKey) {
      const name = { w: 'close', q: 'quit', m: 'minimize', ',': 'settings' }[e.key.toLowerCase()]
      if (name) {
        e.preventDefault()
        if (!e.repeat) action(name)
        return
      }
    }
    const command = { '+': 'zoom-in', '=': 'zoom-in', '-': 'zoom-out', '0': 'actual-size' }[e.key]
    if (command) {
      e.preventDefault()
      action(command)
    }
  })
  if (navigator.platform.startsWith('Win')) {
    const controls = document.createElement('div')
    controls.className = 'desktop-window-buttons'
    controls.setAttribute('role', 'group')
    controls.setAttribute('aria-label', 'Window controls')
    for (const [name, label, symbol] of [
      ['minimize', 'Minimize', '\uE921'],
      ['maximize', 'Maximize', '\uE922'],
      ['close', 'Close window', '\uE8BB']
    ]) {
      const button = document.createElement('button')
      if (name === 'maximize') maximizeButton = button
      button.setAttribute('aria-label', label)
      button.textContent = symbol
      button.onclick = () => action(name)
      controls.append(button)
    }
    document.body.append(controls)
  }
}

async function start(): Promise<void> {
  const api = createApi(transport)
  Object.defineProperty(window, 'checkDesktopUpdates', { value: () => action('check-updates') })
  Object.defineProperty(window, 'outreachmaxx', {
    value: api,
    writable: false,
    configurable: false
  })
  const full = await invoke<boolean>('attach', { events: new Channel<Message>(receive) })
  document.documentElement.toggleAttribute('data-native-fullscreen', full)
  installWindowControls()
  await import('./main')
  action('show')
}
void start().catch(() => action('startup-failed'))
