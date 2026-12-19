import { execFileSync } from 'node:child_process'
import { mkdtemp, writeFile, readFile, rm, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { fixture, launch, repeatReopen } from './window.mjs'

const dir = await mkdtemp(join(tmpdir(), 'omx-tauri-lifecycle-'))
let app
async function until(check, description) {
  const end = Date.now() + 6000
  do {
    if (await check()) return
    await delay(35)
  } while (Date.now() < end)
  throw Error(description)
}
// Only used by x11.mjs inside its dedicated Xvfb display. Exercise the
// GTK menu accelerators and the resulting viewport, not a simulated resize.
async function x11Menu() {
  const x = (...args) => execFileSync('xdotool', args, { encoding: 'utf8', timeout: 5000 }).trim()
  const id = x('search', '--onlyvisible', '--pid', String(app.child.pid)).split('\n').pop()
  assert(id)
  x('windowactivate', '--sync', id)
  const key = (value) => {
    assert.equal(x('getactivewindow'), id)
    x('key', '--clearmodifiers', value)
  }
  const size = (width, height, full = false) =>
    until(
      () =>
        app.evaluate(
          ([w, h, f]) =>
            Math.abs(innerWidth - w) <= (f ? 0 : 1) &&
            Math.abs(innerHeight - h) <= (f ? 0 : 1) &&
            document.documentElement.hasAttribute('data-native-fullscreen') === f,
          [width, height, full]
        ),
      'Unexpected desktop viewport at ' + width + ' x ' + height
    )
  await size(1920, 1080)
  key('ctrl+equal')
  await size(1753, 986)
  key('ctrl+shift+equal')
  await size(1600, 900)
  key('ctrl+0')
  await size(1920, 1080)
  key('ctrl+minus')
  await size(2103, 1183)
  key('ctrl+0')
  await size(1920, 1080)
  // The F11 keysym can map to Alt+F11. Use the keycode in Xvfb's default map.
  key('95')
  await size(2304, 1440, true)
  // GTK stops delivering accelerators once the menu is hidden. The fallback
  // must still use the native close guard and the active Settings listener.
  await app.evaluate(() => {
    window.shortcutLog = []
    window.off = window.outreachmaxx.spaces.onSettings(() => window.shortcutLog.push('settings'))
    window.protect = (event) => {
      event.preventDefault()
      window.shortcutLog.push('blocked')
      void window.outreachmaxx.spaces.afterSave(false)
    }
    window.addEventListener('beforeunload', window.protect)
  })
  await until(async () => (await state()).settings, 'Fullscreen Settings stayed disabled')
  for (const [i, shortcut] of ['ctrl+comma', 'ctrl+w', 'ctrl+q'].entries()) {
    key(shortcut)
    await until(
      async () =>
        (await app.evaluate(() => window.shortcutLog.length)) === i + 1 && !(await state()).pending,
      'Missing ' + shortcut
    )
  }
  assert.deepEqual(await app.evaluate(() => window.shortcutLog), ['settings', 'blocked', 'blocked'])
  await app.evaluate(() => {
    window.off()
    window.removeEventListener('beforeunload', window.protect)
  })
  key('95')
  await size(1920, 1080)
  key('ctrl+m')
  await until(() => app.evaluate(() => document.hidden), 'Minimize did not hide the page')
  x('windowmap', id)
  x('windowactivate', '--sync', id)
  await until(() => app.evaluate(() => !document.hidden), 'Window did not restore')
  assert.deepEqual(await app.evaluate(() => [innerWidth, innerHeight]), [1920, 1080])
  console.log('GTK zoom, reset, fullscreen, minimize and restore passed')
}

const state = () => app.send('state')
try {
  await writeFile(join(dir, 'fixture.json'), '{}')
  await fixture(dir)
  // The executable can spawn successfully and still fail before the
  // service registers its methods. This must fail closed before first paint.
  const worker = join(dir, 'runtime/service/main/index.cjs')
  await rename(worker, worker + '.original')
  await writeFile(worker, 'process.exit(1)')
  await assert.rejects(launch(dir), /exited at startup/)
  await rename(worker + '.original', worker)
  console.log('Missing service handshake stops startup')
  app = await launch(dir)
  assert((await state()).attached)
  const firstHistory = await app.evaluate(() => history.length)
  await assert.rejects(launch(dir), /exited at startup|unavailable/)
  assert((await state()).worker)
  console.log('One writer per profile')
  if (process.platform === 'linux' && process.env.OMX_TEST_X11_CAPTURE === '1') await x11Menu()
  await app.evaluate(() => {
    window.blocks = 0
    window.guard = (e) => {
      window.blocks++
      e.preventDefault()
      void window.outreachmaxx.spaces.afterSave(false)
    }
    window.addEventListener('beforeunload', window.guard)
  })
  await app.send('quit')
  await until(async () => !(await state()).pending, 'Quit veto not delivered')
  assert.equal(await app.evaluate(() => window.blocks), 1)
  assert((await state()).window)
  console.log('Quit guard respected')
  await app.evaluate(() => {
    window.removeEventListener('beforeunload', window.guard)
    window.addEventListener(
      'beforeunload',
      (e) => {
        e.preventDefault()
        const data = {
          profile: { name: 'Synthetic' },
          prefs: {},
          spaces: [{ id: 'sample', name: 'Saved on close' }]
        }
        void window.outreachmaxx.spaces
          .save({ revision: 0, json: JSON.stringify(data), files: [] })
          .then(() => window.outreachmaxx.spaces.afterSave(true))
      },
      { once: true }
    )
  })
  await app.send('close')
  if (process.platform === 'darwin') {
    await until(async () => (await state()).unloaded, 'Closed window retained the document')
    const closed = await state()
    assert(!closed.settings && !closed.attached && closed.worker)
    await app.send('reopen')
    await until(() => app.views === 2, 'New window did not attach')
    assert((await state()).attached)
    assert.equal(await app.evaluate(() => typeof window.guard), 'undefined')
  } else {
    assert.equal((await app.exit).code, 0)
    app = await launch(dir)
  }
  const saved = await app.evaluate(async () => (await window.outreachmaxx.spaces.load()).saved)
  assert.equal(saved.revision, 1)
  assert.equal(JSON.parse(saved.json).spaces[0].name, 'Saved on close')
  console.log('Flush before close, reload on reopen')
  await app.evaluate(() => {
    window.invoked = 0
    window.off = window.outreachmaxx.spaces.onSettings(() => {
      window.invoked++
    })
  })
  await until(async () => (await state()).settings, 'Settings did not re-enable')
  await app.send('settings')
  await until(() => app.evaluate(() => window.invoked === 1), 'Settings event missing')
  await app.evaluate(() => window.off())
  await until(async () => !(await state()).settings, 'Settings remained enabled')
  console.log('Menu subscriptions restored once')
  await app.control('crash')
  await until(async () => !(await state()).worker, 'Worker continued after simulated failure')
  const after = await app.evaluate(async () => (await window.outreachmaxx.spaces.load()).saved)
  assert.deepEqual(after, saved)
  assert(!JSON.parse(await readFile(join(dir, 'fixture.json'), 'utf8')).sends)
  console.log('Service restart, durable workspace, zero deliveries')
  if (process.platform === 'darwin') {
    const before = app.views
    await app.send('close')
    await until(async () => (await state()).unloaded, 'Closed page was not unloaded')
    await app.control('crash')
    await until(async () => !(await state()).worker, 'Background worker did not stop')
    await app.send('reopen')
    await until(() => app.views === before + 1, 'Restart on reopen failed')
    assert.deepEqual(
      await app.evaluate(async () => (await window.outreachmaxx.spaces.load()).saved),
      saved
    )
    assert(!JSON.parse(await readFile(join(dir, 'fixture.json'), 'utf8')).sends)
    console.log('Background service failure recovered on reopen, zero deliveries')
    const repeats = process.argv.includes('--stress') ? 50 : 3
    await repeatReopen(
      app,
      repeats,
      async () => (await window.outreachmaxx.spaces.load()).saved,
      saved
    )
    assert.equal(
      await app.evaluate(() => history.length),
      firstHistory,
      'Closed pages in Back history'
    )
    await app.send('close')
    await until(async () => (await state()).unloaded, 'Window did not unload before Quit')
  }
  await app.send('quit')
  assert.equal((await app.exit).code, 0)
  assert.deepEqual(app.errors, [])
  app = undefined
} finally {
  if (app) await app.close().catch(() => {})
  await rm(dir, { recursive: true, force: true })
}
