import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { PNG } from 'pngjs'
import pixelmatch from 'pixelmatch'
import assert from 'node:assert/strict'

// A repeated color-channel error can be very visible on a pale gradient
// even when most of a screenshot is identical. Count large changes on
// smooth parts of the baseline, away from the edges of letters and shapes.
function colorSpikes(before, after) {
  const { width, height, data } = before
  const current = after.data
  const stride = Math.ceil(width / 64)
  const cells = new Uint16Array(stride * Math.ceil(height / 64))
  let count = 0
  let peak = 0
  for (let y = 1; y < height - 1; y++) {
    pixel: for (let x = 1; x < width - 1; x++) {
      const i = (y * width + x) * 4
      if (
        Math.abs(current[i] - data[i]) < 96 &&
        Math.abs(current[i + 1] - data[i + 1]) < 96 &&
        Math.abs(current[i + 2] - data[i + 2]) < 96
      )
        continue
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const j = i + (dy * width + dx) * 4
          for (let c = 0; c < 3; c++) if (Math.abs(data[j + c] - data[i + c]) > 10) continue pixel
        }
      }
      count++
      const cell = Math.floor(y / 64) * stride + Math.floor(x / 64)
      peak = Math.max(peak, ++cells[cell])
    }
  }
  return { count, peak }
}

const out = resolve(process.env.OMX_TEST_DARK ? 'artifacts/desktop-dark' : 'artifacts/desktop')
const screens = (name) =>
  readdirSync(join(out, name))
    .filter((f) => /^\d.*\.json$/.test(f))
    .sort()
const read = (host, name) => readFileSync(join(out, host, name))
const results = []
const x11 = process.platform === 'linux' && process.env.OMX_TEST_X11_CAPTURE === '1'
const complete = !process.argv.includes('--partial')
if (complete)
  assert.deepEqual(screens('tauri'), screens('electron'), 'Capture both journeys before comparing.')
for (const name of screens('electron')) {
  if (!existsSync(join(out, 'tauri', name)) && !complete) continue
  const base = name.slice(0, -5)
  const [ref, test] = ['electron', 'tauri'].map((host) => JSON.parse(read(host, name)))
  const [a, b] = ['electron', 'tauri'].map((host) => PNG.sync.read(read(host, base + '.png')))
  assert.deepEqual(test.size, ref.size, base + ' viewport')
  assert.deepEqual(test.theme, ref.theme, base + ' theme')
  assert.deepEqual([a.width, a.height], [b.width, b.height], base + ' screenshot dimensions')
  const total = a.width * a.height
  const different = pixelmatch(a.data, b.data, undefined, a.width, a.height, { threshold: 0.1 })
  const changed = []
  let maxDisplacement = 0,
    aligned = 0
  for (const [i, el] of ref.items.entries()) {
    const other = test.items[i]
    if (!other || other.tag !== el.tag || other.cls !== el.cls) {
      changed.push({ i, tag: el.tag, cls: el.cls, reason: 'element mismatch' })
      continue
    }
    const delta = el.box.map((n, j) => Math.round((other.box[j] - n) * 10) / 10)
    const shift = Math.max(...delta.map(Math.abs))
    maxDisplacement = Math.max(maxDisplacement, shift)
    // A single line can have a slightly different advance in WebKit.
    // A changed line count or break in a multi-line label is a regression.
    const rewrap =
      el.lines.length !== other.lines.length ||
      (el.lines.length > 1 &&
        el.lines.some((l, index) => Math.abs(l[2] - other.lines[index][2]) > 4))
    // Mac text inputs include a small inset inside their scrolling area.
    // Check the outside box exactly like any other control.
    const overflow = el.overflow[0] <= 1 && other.overflow[0] > (el.tag === 'INPUT' ? 3 : 1)
    if (x11) {
      // WebKitGTK rounds glyph advances and line boxes on standard DPI
      // screens. Keep the one-pixel measurements in the report as well.
      const name = base + ' ' + (el.cls || el.tag)
      assert.equal(el.lines.length, other.lines.length, name + ' line count')
      if (el.lines.length > 1)
        for (const [j, line] of el.lines.entries())
          assert.ok(Math.abs(line[2] - other.lines[j][2]) <= 20, name + ' line break')
      assert.ok(!overflow, name + ' horizontal overflow')
      assert.ok(shift <= 6, name + ' geometry')
    }
    if (shift > 1 || rewrap || overflow)
      changed.push({ i, tag: el.tag, cls: el.cls, delta, rewrap, overflow })
    else aligned++
  }
  const percent = Number(((different * 100) / total).toFixed(3))
  results.push({
    base,
    pixels: total,
    spikes: colorSpikes(a, b),
    different,
    percent,
    electron: ref.items.length,
    tauri: test.items.length,
    aligned,
    maxDisplacement,
    changed
  })
  console.log(
    base.padEnd(20),
    String(percent).padStart(6) + '%',
    aligned + '/' + ref.items.length,
    'delta',
    maxDisplacement
  )
}
const total = results.reduce((sum, r) => sum + r.pixels, 0)
const different = results.reduce((sum, r) => sum + r.different, 0)
const summary = {
  ...(x11 ? { display: 'x11' } : {}),
  screens: results.length,
  differentPercent: Math.round((100000 * different) / total) / 1000,
  results
}
writeFileSync(join(out, 'comparison.json'), JSON.stringify(summary, null, 2))
console.log(
  summary.screens,
  'screens,',
  summary.differentPercent + '% of pixels differ after antialias tolerance'
)
if (complete) {
  assert.ok(results.length >= 20, 'Missing workflow coverage')
  if (x11) {
    assert.ok(summary.differentPercent <= 1, 'Overall Linux pixel changes exceed 1%')
    for (const r of results) {
      assert.equal(r.tauri, r.electron, r.base + ' element count')
      assert.ok(
        r.changed.every((change) => !change.reason),
        r.base + ' element mismatch'
      )
      assert.ok(
        r.spikes.count <= r.pixels * 0.005 && r.spikes.peak <= 400,
        r.base + ' concentrated color changes'
      )
      assert.ok(r.percent <= 2.5, r.base + ' changed more than 2.5% of pixels')
    }
  } else {
    assert.ok(summary.differentPercent <= 0.65, 'Overall pixel changes exceed 0.65%')
    for (const r of results) {
      assert.equal(r.tauri, r.electron, r.base + ' element count')
      assert.deepEqual(r.changed, [], r.base + ' geometry, text wrapping or overflow')
      assert.ok(
        r.spikes.count <= r.pixels * 0.0005 && r.spikes.peak <= 128,
        r.base + ' has concentrated color changes on a smooth background'
      )
      assert.ok(r.percent <= 1.5, r.base + ' changed more than 1.5% of pixels')
    }
  }
}
