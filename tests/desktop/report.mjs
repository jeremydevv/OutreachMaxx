// Package only the synthetic journey captures. The viewer never reads a
// profile, communicates with the application or makes network requests.
import { copyFileSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const output = resolve(process.argv[2] || 'artifacts/desktop-comparison')
const set = {}
for (const appearance of ['light', 'dark']) {
  const folder = resolve(appearance === 'light' ? 'artifacts/desktop' : 'artifacts/desktop-dark')
  const read = (name) => JSON.parse(readFileSync(join(folder, name + '.json'), 'utf8'))
  const summary = read('comparison')
  const images = join(output, 'Captures', appearance)
  for (const engine of ['electron', 'tauri']) mkdirSync(join(images, engine), { recursive: true })
  const results = summary.results.map((row) => {
    assert.match(row.base, /^\d[\w-]+$/)
    assert.equal(row.electron, row.tauri)
    if (summary.display !== 'x11') assert.deepEqual(row.changed, [])
    const shot = read('tauri/' + row.base)
    for (const engine of ['electron', 'tauri']) {
      const file = join(engine, row.base + '.png')
      copyFileSync(join(folder, file), join(images, file))
    }
    return {
      name: row.base,
      width: shot.size[0],
      height: shot.size[1],
      theme: shot.theme,
      displacement: row.maxDisplacement,
      percent: row.percent,
      count: row.tauri
    }
  })
  set[appearance] = { percent: summary.differentPercent, results }
}
assert.deepEqual(
  set.light.results.map((item) => item.name),
  set.dark.results.map((item) => item.name)
)
const template = readFileSync(join(import.meta.dirname, 'viewer.html'), 'utf8')
const data = JSON.stringify(set).replaceAll('<', '\\u003c')
const target = join(output, 'Visual comparison.html')
writeFileSync(
  target,
  template.replace('/* CAPTURES */ null', () => data)
)
console.log('Wrote ' + target)
