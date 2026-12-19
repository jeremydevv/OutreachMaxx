import { execFileSync } from 'node:child_process'
import { _electron } from 'playwright'
import { createRequire } from 'node:module'
import { writeFile, mkdtemp, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { launch, fixture } from './window.mjs'
import assert from 'node:assert/strict'

if (process.platform !== 'darwin') throw Error('The traffic light test requires AppKit.')
const dir = await mkdtemp(join(tmpdir(), 'omx-tauri-controls-'))
const lib = join(dir, 'controls.node')
const headers = resolve(dirname(process.execPath), '../include/node')
assert(existsSync(join(headers, 'node_api.h')), 'Install Node with its N-API headers.')
execFileSync('xcrun', [
  'clang',
  '-fobjc-arc',
  '-bundle',
  '-undefined',
  'dynamic_lookup',
  '-I' + headers,
  '-framework',
  'AppKit',
  'tests/desktop/lights.m',
  '-o',
  lib
])
await writeFile(join(dir, 'fixture.json'), '{}')
const script = join(dir, 'lights.cjs')
await writeFile(
  script,
  `const {app,BrowserWindow}=require("electron");
app.setPath('userData',__dirname)
app.whenReady().then(()=>{
  const w=new BrowserWindow({width:1120,height:760,useContentSize:true,show:false,
    titleBarStyle:'hidden',trafficLightPosition:{x:22,y:28}})
  w.loadURL('about:blank')
})`
)
let electron, tauri
try {
  electron = await _electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [script]
  })
  await electron.firstWindow()
  await fixture(dir)
  tauri = await launch(dir)
  for (const [width, height] of [
    [1920, 1080],
    [1120, 760],
    [800, 600],
    [1600, 1000]
  ]) {
    await electron.evaluate(
      ({ BrowserWindow }, size) => {
        BrowserWindow.getAllWindows()[0].setContentSize(size.width, size.height, false)
      },
      { width, height }
    )
    if (width !== 1920) await tauri.send('size', { width, height })
    await new Promise((resolve) => setTimeout(resolve, 220))
    const expected = await electron.evaluate(({ BrowserWindow }, lib) => {
      const w = BrowserWindow.getAllWindows()[0]
      return process
        .getBuiltinModule('module')
        .createRequire(lib)(lib)
        .readControls(w.getNativeWindowHandle())
    }, lib)
    const { controls } = await tauri.send('snap')
    assert.equal(expected.length, 3)
    assert(expected.every((rect) => rect[2] > 0 && rect[3] > 0))
    assert.deepEqual(controls, expected, 'Close, minimize and zoom controls at ' + width)
    console.log('Mac window controls', JSON.stringify({ width, height, expected, controls }))
  }
  // One click in the original client is half a Chromium zoom level.
  // Measure the actual viewport, including both engines' rounding.
  const page = await electron.firstWindow()
  for (const [name, level] of [
    ['Zoom In', 0.5],
    ['Zoom In', 1],
    ['Actual Size', 0],
    ['Zoom Out', -0.5],
    ['Zoom Out', -1],
    ['Actual Size', 0]
  ]) {
    await electron.evaluate(({ BrowserWindow }, scale) => {
      BrowserWindow.getAllWindows()[0].webContents.setZoomLevel(scale)
    }, level)
    assert(await tauri.send('view-menu', { name }), 'Missing View command ' + name)
    const viewport = () => [innerWidth, innerHeight]
    const until = Date.now() + 3000
    let expected, measured
    do {
      await new Promise((resolve) => setTimeout(resolve, 50))
      expected = await page.evaluate(viewport)
      measured = await tauri.evaluate(viewport)
      if (measured.every((value, i) => Math.abs(value - expected[i]) <= 1)) break
    } while (Date.now() < until)
    console.log('Mac View menu', JSON.stringify({ name, level, expected, measured }))
    assert(
      measured.every((value, i) => Math.abs(value - expected[i]) <= 1),
      name + ' viewport'
    )
    if (!level) assert.deepEqual(measured, [1600, 1000])
  }
} finally {
  await electron?.close()
  await tauri?.close()
  await rm(dir, { recursive: true, force: true })
}
