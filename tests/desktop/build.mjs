import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { bundleRenderer } from '../../scripts/desktop/bundle.mjs'

const base = resolve('.runtime/desktop')
mkdirSync(base, { recursive: true })
const command = (name, args) => execFileSync(name, args, { stdio: 'inherit' })
function snapshot() {
  const hash = createHash('sha256')
  for (const root of ['src', 'tests/fixtures']) {
    for (const file of readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((d) => d.isFile())
      .map((d) => resolve(d.parentPath, d.name))
      .sort()) {
      hash.update(file).update(readFileSync(file))
    }
  }
  return hash.digest('hex')
}

for (let pass = 0; pass < 4; pass++) {
  const revision = snapshot()
  if (process.argv.includes('--reference')) {
    command(process.execPath, [
      'node_modules/electron-vite/bin/electron-vite.js',
      'build',
      '--outDir',
      '.runtime/desktop/reference-build',
      '--logLevel',
      'error'
    ])
  }
  await bundleRenderer({ destination: resolve(base, 'web') })
  if (snapshot() === revision) {
    writeFileSync(resolve(base, 'compared-sources'), revision)
    break
  }
  if (pass === 3) throw Error('Renderer changed during comparison builds.')
  console.log('Renderer source changed during the builds. Repeating both.')
}
command('cargo', [
  'build',
  '--locked',
  '--manifest-path',
  'src-tauri/Cargo.toml',
  '--profile',
  'desktop-test',
  '--features',
  'desktop-test',
  '--jobs',
  '4'
])
