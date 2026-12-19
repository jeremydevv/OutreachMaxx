import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { copyFile, mkdir, readFile, symlink, writeFile, rename } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { bundleService } from '../../scripts/desktop/bundle.mjs'
import { providers } from './providers.mjs'

export async function fixture(dir) {
  const runtime = join(dir, 'runtime')
  await mkdir(runtime, { recursive: true })
  await bundleService({
    destination: runtime,
    development: true,
    plugins: providers,
    entry: 'tests/desktop/worker.mjs'
  })
  const node = process.platform === 'win32' ? 'node.exe' : 'node'
  const resources = resolve('.runtime/desktop/runtime')
  if (process.platform === 'win32') await copyFile(join(resources, node), join(runtime, node))
  else await symlink(join(resources, node), join(runtime, node))
  await symlink(join(resources, 'node_modules'), join(runtime, 'node_modules'), 'junction')
}

export async function launch(dir, directoryPort) {
  const command = resolve(
    process.env.OMX_TEST_BINARY ||
      'src-tauri/target/desktop-test/outreachmaxx' + (process.platform === 'win32' ? '.exe' : '')
  )
  const child = spawn(command, [], {
    env: {
      ...process.env,
      OMX_TEST_ROOT: dir,
      OUTREACH_DIRECTORY_FIXTURE: directoryPort ? String(directoryPort) : ''
    },
    stdio: ['pipe', 'pipe', 'pipe']
  })
  const errors = []
  const pending = new Map()
  let counter = 0,
    started,
    stopped,
    views = 0
  const ready = new Promise((ok, fail) => {
    const timer = setTimeout(
      () => fail(Error('Desktop did not start: ' + errors.slice(-4).join(' '))),
      15000
    )
    started = () => {
      clearTimeout(timer)
      ok()
    }
    stopped = () => {
      clearTimeout(timer)
      fail(Error('Desktop exited at startup: ' + errors.slice(-4).join(' ')))
    }
  })
  const exit = new Promise((resolve) =>
    child.once('exit', (code, signal) => {
      stopped()
      for (const handler of pending.values())
        handler({ error: 'Desktop stopped (' + (signal ?? code) + ')' })
      pending.clear()
      resolve({ code, signal })
    })
  )
  child.stdin.on('error', (error) => {
    if (error.code !== 'EPIPE') errors.push(error.message)
  })
  child.on('error', (error) => {
    errors.push(error.message)
    stopped()
  })
  child.stderr.on('data', (buffer) => errors.push(buffer.toString().slice(-500)))
  createInterface({ input: child.stdout }).on('line', (line) => {
    if (!line.startsWith('OMX ')) return
    const msg = JSON.parse(line.slice(4))
    if (msg.ready) {
      views++
      started()
    } else if (msg.id) pending.get(msg.id)?.(msg)
    else if (msg.error) errors.push(msg.error)
  })
  function send(kind, data = {}, timeout = 10000) {
    return new Promise((ok, fail) => {
      const id = ++counter
      const timer = setTimeout(() => {
        pending.delete(id)
        fail(Error('Desktop ' + kind + ' (' + id + ') timed out. ' + errors.slice(-2).join(' ')))
      }, timeout)
      pending.set(id, ({ result, error }) => {
        clearTimeout(timer)
        pending.delete(id)
        if (error) fail(Error(error))
        else ok(result)
      })
      child.stdin.write(JSON.stringify({ id, kind, ...data }) + '\n')
    })
  }
  const evaluate = (fn, arg) =>
    send('eval', {
      source: typeof fn === 'function' ? '(' + fn.toString() + ')(' + JSON.stringify(arg) + ')' : fn
    })
  async function control(kind) {
    const id = Date.now() * 100 + (++counter % 100)
    const path = join(dir, 'control.json')
    await writeFile(path + '.tmp', JSON.stringify({ kind, id }))
    await rename(path + '.tmp', path)
    const reply = join(dir, 'reply-' + id)
    if (kind === 'crash') return
    const deadline = Date.now() + 3000
    while (Date.now() < deadline) {
      if (existsSync(reply)) return JSON.parse(await readFile(reply, 'utf8'))
      await delay(15)
    }
    throw Error('Fixture control timeout ' + kind)
  }
  async function close() {
    if (child.exitCode === null) child.stdin.end()
    const timer = setTimeout(() => child.kill('SIGKILL'), 7000)
    const status = await exit
    clearTimeout(timer)
    if (status.code !== 0) throw Error('Desktop terminated unexpectedly: ' + JSON.stringify(status))
  }
  async function screenshot({ path }) {
    const metrics = await send('snap')
    await copyFile(join(dir, 'screen.png'), path)
    return metrics
  }
  try {
    await ready
    // GTK keeps an unmapped webview at 0 × 0. Use the real test display for
    // sizing and resize observation, including the virtualized contact list.
    if (process.platform === 'linux') {
      await send('show')
      const until = Date.now() + 5000
      while (
        !(await evaluate(
          () => innerWidth > 0 && innerHeight > 0 && document.visibilityState === 'visible'
        ))
      ) {
        if (Date.now() >= until) throw Error('The WebKit window did not map on the test display.')
        await delay(35)
      }
    }
    return {
      send,
      evaluate,
      control,
      errors,
      child,
      close,
      screenshot,
      exit,
      get views() {
        return views
      }
    }
  } catch (e) {
    await close().catch(() => {})
    throw e
  }
}

// Check both the system's close request and an in-app close. A new view
// must never inherit listeners or state from the prior document.
export async function repeatReopen(app, repeats, read, expected) {
  async function waitFor(check, message) {
    const until = Date.now() + 6000
    while (Date.now() < until) {
      if (await check()) return
      await delay(35)
    }
    throw Error(message)
  }

  const initial = await app.evaluate(() => history.length)
  for (let i = 0; i < repeats; i++) {
    const next = app.views + 1
    await app.evaluate(() => {
      window.stale = 'previous session'
      document.body.style.background = 'rgb(12,34,56)'
    })
    await app.send(i % 2 ? 'native-close' : 'close')
    await waitFor(async () => (await app.send('state')).unloaded, 'Old page still loaded')
    const hidden = await app.send('state')
    assert(!hidden.attached && !hidden.settings && hidden.worker)
    await app.send('reopen')
    await waitFor(() => app.views === next, 'New session did not attach')
    assert.equal(await app.evaluate(() => typeof window.stale), 'undefined')
    assert.equal(await app.evaluate(() => history.length), initial, 'Closed pages in Back history')
    assert.deepEqual(await app.evaluate(read), expected)
  }
  console.log(
    repeats + ' close/reopen cycles preserved the saved workspace and unloaded each prior page'
  )
}
