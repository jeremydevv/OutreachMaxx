import { restoreTransfer } from '../preload/workspace-change'
import { readWorkspace } from '../main/spaces-store'
import { createInterface } from 'node:readline'
import { cancelWork, syncMail } from '../main/desk-service'
import { registerOnboarding } from '../main/onboarding-ipc'
import { registerOutreach } from '../main/outreach-ipc'
import { registerSpaces } from '../main/spaces-ipc'
import type { DesktopSession, Handler } from '../main/session'
import { replyToHost, send, type HostResponse } from './protocol'

const handlers = new Map<string, Handler>()
const closing = new Set<() => void>()
let stopped = false
let active = 0
let generation = 0
function attachSession(): void {
  if (handlers.size || stopped) return
  const current = ++generation
  const attached = (): boolean => !stopped && current === generation
  const session: DesktopSession = {
    isDestroyed: () => !attached(),
    webContents: {
      send(event, ...args) {
        if (attached()) send({ event, args })
      }
    },
    handle(channel, handler) {
      if (handlers.has(channel)) throw Error('Duplicate desktop handler')
      handlers.set(channel, handler)
    },
    onClose: (fn) => closing.add(fn),
    // External navigation and reload are disabled by the native window.
    onNavigate: () => {},
    settingsEnabled: (enabled) => {
      if (attached()) send({ control: 'settings', enabled: enabled === true })
    },
    afterSave: (ready) => {
      if (attached()) send({ control: 'after-save', enabled: ready === true })
    }
  }
  registerOnboarding(session)
  registerOutreach(session)
  registerSpaces(session)
}
function detachSession(): void {
  generation++
  for (const cleanup of closing) cleanup()
  closing.clear()
  handlers.clear()
}
attachSession()

type Request = { id: number; method: string; args: unknown[] }
type Input =
  Request | { host: number; result: HostResponse } | { command: 'shutdown' | 'resume' | 'detach' }

async function dispatch({ id, method, args }: Request): Promise<void> {
  const run = handlers.get(method)
  if (!run || !Array.isArray(args) || args.length > 3) throw Error('Unknown desktop request.')
  if (
    method === 'spaces:save' &&
    args.length === 1 &&
    args[0] &&
    typeof args[0] === 'object' &&
    'change' in args[0]
  ) {
    // Reconstruct from the durable snapshot so restarting a service needs no
    // retry. The normal save handler still validates the entire record, the
    // attachment set and the revision inside the write transaction.
    args[0] = restoreTransfer(
      await readWorkspace(),
      args[0] as Parameters<typeof restoreTransfer>[1]
    )
  }
  if (method === 'spaces:file') {
    const value = args[0]
    if (typeof value !== 'string' || !value.length || value.length > 13_981_016)
      throw Error('Choose a file up to 10 MB.')
    const bytes = Buffer.from(value, 'base64')
    if (bytes.toString('base64') !== value) throw Error('The file is unreadable.')
    args[0] = bytes
  }
  const value = await run(...(args as never[]))
  const result =
    method === 'spaces:read' ? Buffer.from(value as Uint8Array).toString('base64') : value
  // A missing JSON property and a null value have different meanings for optional fields.
  send({ id, result: result ?? null })
}

// Sleep pauses JS timers. A missed tick triggers the same guarded sync used at
// launch and by explicit sync. Never replay interrupted deliveries or AI work.
let lastTick = Date.now()
let nextSync = lastTick + 5000
function sync(): void {
  nextSync = Date.now() + 120_000
  void syncMail().catch(() => undefined)
}
const timer = setInterval(() => {
  const now = Date.now()
  if (now >= nextSync || now - lastTick > 15_000 || now < lastTick) sync()
  lastTick = now
}, 5000)
timer.unref()

function shutdown(): void {
  if (stopped) return
  stopped = true
  clearInterval(timer)
  detachSession()
  cancelWork()
  process.stdin.pause()
  // Give already accepted writes time to settle if the host closes the pipe.
  if (!active) process.exitCode = 0
  setTimeout(() => process.exit(0), 3500).unref()
}

function handle(input: Input): void {
  if (stopped) return
  if ('host' in input) return replyToHost(input.host, input.result)
  if ('command' in input) {
    if (input.command === 'shutdown') return shutdown()
    if (input.command === 'resume') {
      attachSession()
      return sync()
    }
    if (input.command === 'detach') return detachSession()
    return
  }
  if (!Number.isSafeInteger(input.id)) throw Error('Invalid request identity.')
  active++
  void dispatch(input)
    .catch((e) => {
      const error =
        e instanceof Error && e.message.length <= 2048 && !('code' in e)
          ? e.message
          : 'The desktop action could not finish. Try again.'
      send({ id: input.id, error })
    })
    .finally(() => {
      active--
    })
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
input.on('line', (line) => {
  try {
    handle(JSON.parse(line))
  } catch {
    // A framing error can never be interpreted as a second request.
    input.close()
  }
})
input.once('close', shutdown)
process.stdout.on('error', shutdown)
process.once('SIGTERM', shutdown)
send({ control: 'ready', methods: [...handlers.keys()].sort() })
