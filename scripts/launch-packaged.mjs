/* eslint-disable @typescript-eslint/explicit-function-return-type -- Native Node.js test driver. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// Windows GUI programs do not reliably forward Chromium's startup banner to
// Playwright. Start the packaged executable directly, with a loopback listener
// in this test process only. The application ships without these arguments.
export async function launchPackaged(binary, env, args, asar) {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))
  const child = spawn(
    binary,
    [...args, '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + port],
    { env, stdio: ['ignore', 'ignore', 'pipe'] }
  )
  const done = once(child, 'exit').catch(() => [])
  let browser
  let diagnostics = ''
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (text) => {
    diagnostics = (diagnostics + text).slice(-4096)
  })
  const close = async () => {
    await browser?.close().catch(() => {})
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await Promise.race([done, delay(5000, null, { ref: false })])
  }
  try {
    const endpoint = 'http://127.0.0.1:' + port
    const deadline = Date.now() + 45000
    while (Date.now() < deadline) {
      if (child.exitCode !== null || child.signalCode !== null)
        throw Error('Packaged app exited during startup with code ' + child.exitCode)
      const response = await fetch(endpoint + '/json/version', {
        redirect: 'error',
        signal: AbortSignal.timeout(1200)
      }).catch(() => null)
      if (response?.ok) {
        const version = await response.json()
        assert.ok(version.webSocketDebuggerUrl.startsWith('ws://127.0.0.1:' + port + '/'))
        browser = await chromium.connectOverCDP(version.webSocketDebuggerUrl, { timeout: 15000 })
        break
      }
      await delay(250)
    }
    if (!browser) {
      const reason = diagnostics.match(/(?:FATAL|ERROR):[a-zA-Z0-9_.()\\/]+/)?.[0]
      throw Error('The packaged browser did not start.' + (reason ? ' ' + reason : ''))
    }
    const [context] = browser.contexts()
    const page = context.pages()[0] ?? (await context.waitForEvent('page', { timeout: 30000 }))
    await page.waitForURL((url) => url.protocol === 'file:', { timeout: 30000 })
    assert.equal(fileURLToPath(page.url()), join(asar, 'out', 'renderer', 'index.html'))
    return { page, close }
  } catch (error) {
    await close()
    throw error
  }
}
