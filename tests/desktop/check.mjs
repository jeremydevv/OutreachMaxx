// All account, delivery, model and search actions use isolated providers.
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { readFileSync, rmSync } from 'node:fs'

process.chdir(resolve(import.meta.dirname, '../..'))
const mac = process.platform === 'darwin'
const x11 = process.platform === 'linux' && process.argv.includes('--x11')
const env = { ...process.env }
for (const key of [
  'OMX_TEST_DARK',
  'OMX_TEST_BINARY',
  'ELECTRON_RUN_AS_NODE',
  'ELECTRON_RENDERER_URL',
  'NODE_PATH',
  'NODE_OPTIONS'
])
  delete env[key]
if (x11) env.OMX_TEST_X11_CAPTURE = '1'
else delete env.OMX_TEST_X11_CAPTURE
const run = (name, ...args) =>
  execFileSync(process.execPath, [name + '.mjs', ...args], { env, stdio: 'inherit' })
const test = (name, ...args) => run('tests/desktop/' + name, ...args)
const journey = (...args) => run('tests/spaces-connected', ...args)

if (process.argv.includes('--package')) {
  test('package')
  test('hardware')
  if (mac) {
    test('launch-mac')
    test('launch-mac', '--delayed-start')
  }
} else {
  run('scripts/desktop/prepare', '--development')
  test('build', ...(mac || x11 ? ['--reference'] : []))
  execFileSync(
    'cargo',
    ['test', '--locked', '--manifest-path', 'src-tauri/Cargo.toml', '--profile', 'desktop-test'],
    { env, stdio: 'inherit' }
  )
  for (const name of ['lifecycle', 'data', 'large']) test(name)
  test('large', '--compact')
  journey('--tauri', '--interrupt-send')
  journey('--tauri', '--undo-attachment')
  journey('--tauri', '--review-updates')
  if (mac || x11) {
    if (mac) test('traffic')
    for (const appearance of ['light', 'dark']) {
      console.log('Comparing ' + appearance + ' system appearance')
      if (appearance === 'dark') env.OMX_TEST_DARK = '1'
      const path = 'artifacts/desktop' + (env.OMX_TEST_DARK ? '-dark' : '') + '/comparison.json'
      rmSync(path, { force: true })
      journey('--directory', '--compare')
      journey('--directory', '--compare', '--tauri')
      test('compare')
      console.log(JSON.parse(readFileSync(path, 'utf8')).screens + ' checked workflow layouts')
    }
  } else journey('--directory', '--tauri')
}
