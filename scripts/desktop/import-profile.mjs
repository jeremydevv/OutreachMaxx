import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
const root = resolve(import.meta.dirname, '../..')
process.chdir(root)
const flags = process.argv.slice(2)
if (flags.length !== 1 || !['--development', '--production'].includes(flags[0]))
  throw Error('Select exactly one existing profile with --development or --production.')
const dir = resolve('.runtime/desktop')
mkdirSync(dir, { recursive: true, mode: 0o700 })
const outfile = resolve(dir, 'import-profile.cjs')
await build({
  entryPoints: ['scripts/desktop/unwrap-profile.ts'],
  outfile,
  platform: 'node',
  format: 'cjs',
  bundle: true,
  external: ['electron', '@napi-rs/keyring']
})
const env = { ...process.env }
for (const name of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_RENDERER_URL', 'NODE_OPTIONS', 'NODE_PATH'])
  delete env[name]
const result = spawnSync(createRequire(import.meta.url)('electron'), [outfile, flags[0]], {
  env,
  stdio: 'inherit'
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
