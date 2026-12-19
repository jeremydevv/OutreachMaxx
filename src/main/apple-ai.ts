import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { resourcesPath, app } from './platform'
import type { AppleStatus } from '../preload/spaces'

const messages = {
  disabled: 'Turn on Apple Intelligence in System Settings, then try again.',
  preparing: 'Apple Intelligence is still downloading. Try again when it’s ready.',
  unsupported: 'Apple Intelligence needs a supported device and operating system.',
  unavailable: 'Apple Intelligence is unavailable. Check System Settings or write manually.',
  failed: 'Apple Intelligence couldn’t finish the draft. Try again or write manually.',
  busy: 'Apple Intelligence is busy. Try again in a moment.',
  language: 'Apple Intelligence doesn’t support this language. Try a different language.',
  declined:
    'Apple Intelligence couldn’t write this message. Check the selected details or write manually.',
  tooLong: 'Choose fewer profile details for Apple Intelligence, then try again.'
}
type Answer = { status: 'available' | keyof typeof messages; subject?: string; body?: string }
type Input = { instructions: string; prompt: string }

async function invoke(input?: Input, signal?: AbortSignal): Promise<Answer> {
  signal?.throwIfAborted()
  if (process.platform !== 'darwin' || process.arch !== 'arm64') return { status: 'unsupported' }
  const binary = app.isPackaged
    ? join(resourcesPath(), 'vault', 'OutreachAppleAI')
    : join(app.getAppPath(), '.runtime', 'vault', 'OutreachAppleAI')
  const payload = input ? JSON.stringify(input) : ''
  if (Buffer.byteLength(payload) > 32768) throw Error(messages.tooLong)
  return new Promise((resolve, reject) => {
    const child = execFile(
      binary,
      [input ? 'draft' : 'status'],
      {
        env: { PATH: '/usr/bin:/bin', HOME: app.getPath('home') },
        signal,
        encoding: 'utf8',
        timeout: input ? 60_000 : 5_000,
        maxBuffer: 32768
      },
      (error, output) => {
        if (signal?.aborted) return reject(signal.reason)
        if (!error) {
          try {
            const answer: Answer = JSON.parse(output)
            if (answer.status === 'available' || Object.hasOwn(messages, answer.status))
              return resolve(answer)
          } catch {
            /* Diagnostics can include model content. Never forward them. */
          }
        }
        resolve({ status: 'unavailable' })
      }
    )
    child.stdin?.on('error', () => {
      /* execFile reports helper failures above. */
    })
    child.stdin?.end(payload)
  })
}
export async function appleStatus(): Promise<AppleStatus> {
  const { status } = await invoke()
  switch (status) {
    case 'available':
    case 'unsupported':
    case 'disabled':
    case 'preparing':
      return status
    default:
      return 'unavailable'
  }
}
export async function requireApple(): Promise<void> {
  const status = await appleStatus()
  if (status !== 'available') throw Error(messages[status])
}
export async function appleDraft(input: Input, signal: AbortSignal): Promise<string> {
  const result = await invoke(input, signal)
  if (result.status !== 'available') throw Error(messages[result.status])
  if (typeof result.subject !== 'string' || typeof result.body !== 'string')
    throw Error(messages.failed)
  return JSON.stringify({ subject: result.subject, body: result.body })
}
