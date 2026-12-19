import type { View } from './session'
import { shell } from './platform'
import { createHash, randomBytes } from 'node:crypto'
import { readCredentials, updateCredentials } from './credentials'
import { accountOrigin } from './browser-handoff'

// Only account-specific messages may cross the renderer boundary. Browser
// launch failures can include the complete request URL or a local file path.
class AccountFailure extends Error {}
function accountMessage(error: unknown): string {
  return error instanceof AccountFailure
    ? error.message
    : 'Couldn’t reach OutreachMaxx. Check your connection and try again.'
}

export class AccountAuth {
  private pending: AbortController | null = null
  private generation = 0
  constructor(private readonly window: View) {}
  cancel(): void {
    this.generation++
    this.pending?.abort()
    this.pending = null
  }
  private async api(
    path: string,
    body?: object,
    token?: string,
    signal?: AbortSignal
  ): Promise<Record<string, unknown>> {
    const response = await fetch(accountOrigin() + '/api/auth/' + path, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(12000)])
        : AbortSignal.timeout(12000),
      headers: {
        ...(body ? { 'Content-Type': 'application/json', Origin: accountOrigin() } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    })
    if (!response.ok) {
      if (response.status === 401 && path === 'desktop/logout') return { ok: true }
      if (response.status === 410)
        throw new AccountFailure('This sign-in request has ended. Start again from the app.')
      if (response.status === 429)
        throw new AccountFailure('Too many attempts. Wait a minute and try again.')
      if (response.status === 503)
        throw new AccountFailure('Account sign-in is unavailable. You can continue locally.')
      throw new AccountFailure('Couldn’t complete sign-in. Try again.')
    }
    return (await response.json()) as Record<string, unknown>
  }
  async status(): Promise<{ connected: boolean; email?: string }> {
    const saved = (await readCredentials()).account
    if (!saved || saved.origin !== accountOrigin() || saved.expires * 1000 <= Date.now())
      return { connected: false }
    try {
      const data = await this.api('desktop/me', undefined, saved.token)
      const account = data.account as { email?: unknown } | undefined
      return typeof account?.email === 'string'
        ? { connected: true, email: account.email }
        : { connected: false }
    } catch {
      return { connected: false }
    }
  }
  async signOut(): Promise<void> {
    this.cancel()
    const saved = (await readCredentials()).account
    if (saved && saved.origin === accountOrigin()) await this.api('desktop/logout', {}, saved.token)
    await updateCredentials((record) => {
      delete record.account
    })
  }
  async start(): Promise<{ ok: true; code: string } | { ok: false; message: string }> {
    this.cancel()
    const generation = this.generation,
      controller = new AbortController()
    this.pending = controller
    try {
      await readCredentials().catch(() => {
        throw new AccountFailure(
          'Couldn’t read secure storage on this device. Check app access and try again.'
        )
      })
      if (controller.signal.aborted) return { ok: false, message: 'Sign-in cancelled.' }
      const verifier = randomBytes(32).toString('base64url')
      const data = await this.api(
        'desktop/start',
        { challenge: createHash('sha256').update(verifier).digest('base64url') },
        undefined,
        controller.signal
      )
      if (generation !== this.generation) return { ok: false, message: 'Sign-in cancelled.' }
      if (
        typeof data.id !== 'string' ||
        !/^[A-Za-z0-9_-]{43}$/.test(data.id) ||
        typeof data.secret !== 'string' ||
        !/^[A-Za-z0-9_-]{43}$/.test(data.secret) ||
        typeof data.code !== 'string' ||
        !/^[A-Z0-9_-]{8}$/.test(data.code)
      )
        throw new AccountFailure('Couldn’t start sign-in. Try again.')
      // Leaving the account screen must also end the request in the browser.
      // Use an independent signal since the polling controller is now aborted.
      const withdraw = (): void => {
        void this.api('desktop/cancel', { id: data.id, secret: data.secret, verifier }).catch(
          () => {
            // A consumed or expired request has already ended. When offline, the
            // outstanding link expires on the server without a collected session.
          }
        )
      }
      controller.signal.addEventListener('abort', withdraw, { once: true })
      const url = new URL('/desktop/authorize', accountOrigin())
      url.hash = new URLSearchParams({ request: data.id }).toString()
      try {
        await shell.openExternal(url.href)
      } catch {
        throw new AccountFailure(
          'Couldn’t open your browser. Check your default browser and try again.'
        )
      }
      if (controller.signal.aborted) return { ok: false, message: 'Sign-in cancelled.' }
      void this.poll(data.id, data.secret, verifier, controller, generation)
      return { ok: true, code: data.code }
    } catch (e) {
      if (controller.signal.aborted) return { ok: false, message: 'Sign-in cancelled.' }
      if (this.pending === controller) this.cancel()
      return { ok: false, message: accountMessage(e) }
    }
  }
  private async poll(
    id: string,
    secret: string,
    verifier: string,
    controller: AbortController,
    generation: number
  ): Promise<void> {
    const deadline = Date.now() + 300000
    const emit = (data: object): void => {
      if (!this.window.isDestroyed() && generation === this.generation)
        this.window.webContents.send('account:event', data)
    }
    try {
      while (Date.now() < deadline && !controller.signal.aborted) {
        await new Promise<void>((resolve, reject) => {
          const stop = (): void => {
            clearTimeout(timer)
            reject(new Error('Cancelled'))
          }
          const timer = setTimeout(() => {
            controller.signal.removeEventListener('abort', stop)
            resolve()
          }, 3000)
          controller.signal.addEventListener('abort', stop, { once: true })
        })
        const result = await this.api(
          'desktop/poll',
          { id, secret, verifier },
          undefined,
          controller.signal
        )
        if (result.status === 'denied') {
          emit({ type: 'error', message: 'Device connection cancelled.' })
          return
        }
        if (result.status !== 'connected') continue
        if (
          typeof result.token !== 'string' ||
          !/^[A-Za-z0-9_-]{43}$/.test(result.token) ||
          typeof result.expires !== 'number' ||
          result.expires * 1000 <= Date.now()
        )
          throw new AccountFailure('Couldn’t confirm your account. Try signing in again.')
        const token = result.token,
          expires = result.expires
        try {
          const previous = await updateCredentials((record) => {
            controller.signal.throwIfAborted()
            const account = record.account
            record.account = { token, expires, origin: accountOrigin() }
            return account
          })
          // The user can choose local mode while the encrypted file is being
          // written. Undo only this connection, leaving later choices alone.
          if (controller.signal.aborted) {
            await updateCredentials((record) => {
              if (record.account?.token !== token) return
              if (previous) record.account = previous
              else delete record.account
            })
            controller.signal.throwIfAborted()
          }
        } catch {
          // Withdraw the newly minted session if it could not be kept.
          void this.api('desktop/logout', {}, token).catch(() => {})
          throw new AccountFailure(
            'Couldn’t save your account on this device. Check secure storage and try again.'
          )
        }
        emit({ type: 'connected' })
        return
      }
      emit({ type: 'error', message: 'Sign-in expired. Start again.' })
      controller.abort()
    } catch (e) {
      if (!controller.signal.aborted)
        emit({
          type: 'error',
          message: accountMessage(e)
        })
      controller.abort()
    } finally {
      if (this.pending === controller) this.pending = null
    }
  }
}
