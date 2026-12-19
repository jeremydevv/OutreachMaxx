import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { join, dirname } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { modelThreads } from './budget'
import { modelPath, verifyModel, type Model } from './storage'

export type ModelTask = {
  instructions: string
  prompt: string
  schema: object
  maxTokens?: number
}
type Session = {
  id: string
  child: ChildProcess
  socket: string
  key: string
  ready: boolean
  clean: () => void
}
const unavailable = 'Couldn’t load this model. Close other apps or choose a smaller model.'
const interrupted = 'The local model stopped. Your saved drafts are unchanged.'

// A private Unix socket, never a TCP listener. The engine inherits no provider
// credentials or user configuration and has no tools or agent endpoints enabled.
function send(
  session: Session,
  signal: AbortSignal,
  body?: object
): Promise<{ status: number; data: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath: session.socket,
        agent: false,
        method: body ? 'POST' : 'GET',
        path: body ? '/v1/chat/completions' : '/health',
        signal,
        headers: {
          Authorization: 'Bearer ' + session.key,
          'Content-Type': 'application/json',
          Connection: 'close'
        }
      },
      (res) => {
        let data = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
          data += chunk
          if (data.length > 256000) res.destroy(Error(interrupted))
        })
        res.on('error', () => reject(Error(interrupted)))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, data }))
      }
    )
    req.on('error', () => reject(Error(interrupted)))
    req.end(body ? JSON.stringify(body) : undefined)
  })
}

export class LocalEngine {
  private current?: Session
  private idle?: ReturnType<typeof setTimeout>
  private active = false
  constructor(
    private readonly binary: string,
    private readonly root: string,
    private readonly notify: () => void = () => {}
  ) {}
  get loaded(): string | undefined {
    return this.current?.ready ? this.current.id : undefined
  }
  get busy(): boolean {
    return this.active
  }

  stop(): void {
    clearTimeout(this.idle)
    const session = this.current
    this.current = undefined
    if (!session) return
    session.child.kill('SIGTERM')
    // Electron can exit before Node receives the child's close event. Remove
    // the private socket synchronously and retry on close if it was busy.
    session.clean()
    const force = setTimeout(() => {
      if (session.child.exitCode === null && session.child.signalCode === null)
        session.child.kill('SIGKILL')
    }, 2000)
    force.unref()
    session.child.once('close', () => clearTimeout(force))
    this.notify()
  }

  private async start(model: Model, signal: AbortSignal): Promise<Session> {
    signal.throwIfAborted()
    if (this.current?.id === model.id && this.current.ready) return this.current
    this.stop()
    const file = modelPath(this.root, model)
    if (!(await verifyModel(file, model, signal)))
      throw Error('This model is missing or damaged. Download it again in Settings.')
    signal.throwIfAborted()
    // Keep the socket below macOS's sockaddr_un length limit. mkdtemp uses 0700.
    const temp = mkdtempSync('/tmp/omx-')
    const socket = join(temp, 'model.sock')
    const key = randomBytes(32).toString('base64url')
    const threads = String(modelThreads())
    const child = spawn(
      this.binary,
      [
        '--model',
        file,
        '--host',
        socket,
        '--offline',
        '--no-ui',
        '--no-agent',
        '--no-mmproj',
        '--no-slots',
        '--no-cache-idle-slots',
        '--cache-ram',
        '0',
        '--no-context-shift',
        '--parallel',
        '1',
        '--ctx-size',
        '4096',
        '--threads',
        threads,
        '--threads-batch',
        threads,
        '--reasoning',
        'off',
        '--log-disable',
        '--sleep-idle-seconds',
        '120'
      ],
      {
        stdio: 'ignore',
        cwd: temp,
        env: {
          HOME: temp,
          TMPDIR: temp,
          PATH: '/usr/bin:/bin',
          LLAMA_API_KEY: key,
          ...(process.platform === 'linux' ? { LD_LIBRARY_PATH: dirname(this.binary) } : {})
        }
      }
    )
    let cleaned = false
    const clean = (): void => {
      if (cleaned) return
      try {
        rmSync(temp, { recursive: true, force: true })
        cleaned = true
      } catch {
        // A busy scratch directory should never prevent quitting the app.
      }
    }
    const session = { id: model.id, child, key, socket, ready: false, clean }
    this.current = session
    child.on('error', () => {
      /* Startup and inference report errors without raw diagnostics. */
    })
    child.once('close', () => {
      clean()
      if (this.current === session) {
        this.current = undefined
        this.notify()
      }
    })
    const start = Date.now()
    while (this.current === session && Date.now() - start < 90_000) {
      signal.throwIfAborted()
      const result = await send(
        session,
        AbortSignal.any([signal, AbortSignal.timeout(1500)])
      ).catch(() => undefined)
      if (result?.status === 200 && this.current === session) {
        signal.throwIfAborted()
        session.ready = true
        this.notify()
        return session
      }
      await delay(120, undefined, { signal })
    }
    throw Error(unavailable)
  }
  async run(model: Model, signal: AbortSignal, task?: ModelTask): Promise<string> {
    if (this.active) throw Error('Wait for the current local request to finish.')
    this.active = true
    clearTimeout(this.idle)
    const cancel = (): void => this.stop()
    signal.addEventListener('abort', cancel, { once: true })
    try {
      const session = await this.start(model, signal)
      if (!task) return ''
      const answer = await send(session, AbortSignal.any([signal, AbortSignal.timeout(120_000)]), {
        messages: [
          { role: 'system', content: task.instructions },
          { role: 'user', content: task.prompt }
        ],
        stream: false,
        cache_prompt: false,
        temperature: 0,
        seed: 1,
        max_tokens: task.maxTokens ?? 512,
        chat_template_kwargs: { enable_thinking: false },
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'output', strict: true, schema: task.schema }
        }
      })
      signal.throwIfAborted()
      if (answer.status === 400 || answer.status === 413)
        throw Error('Choose fewer profile details and try again.')
      if (answer.status !== 200) throw Error(interrupted)
      let value
      try {
        value = JSON.parse(answer.data).choices[0]
      } catch {
        throw Error(interrupted)
      }
      if (
        value?.finish_reason !== 'stop' ||
        typeof value.message?.content !== 'string' ||
        !value.message.content.trim()
      )
        throw Error('The model couldn’t finish. Try another model or write manually.')
      return value.message.content
    } catch (e) {
      this.stop()
      signal.throwIfAborted()
      if (e instanceof Error && [unavailable, interrupted].includes(e.message)) throw e
      if (e instanceof Error && !('code' in e)) throw e
      throw Error(unavailable)
    } finally {
      this.active = false
      signal.removeEventListener('abort', cancel)
      if (this.current) {
        this.idle = setTimeout(() => this.stop(), 90_000)
        this.idle.unref()
      }
    }
  }
}
