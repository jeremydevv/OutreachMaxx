import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { _electron } from 'playwright'
import { providers } from './providers.mjs'

// Baseline uses the same isolated providers and production renderer as
// the full connected comparison. Only the normal Electron transport differs.
export async function reference(dir) {
  for (const name of ['renderer', 'preload'])
    await symlink(resolve('.runtime/desktop/reference-build', name), join(dir, name), 'dir')
  await mkdir(join(dir, 'data'))
  await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: 'import "./tests/fixtures/spaces-providers.mjs";import "./src/main/index.ts";'
    },
    outfile: join(dir, 'main/index.cjs'),
    platform: 'node',
    format: 'cjs',
    bundle: true,
    external: ['electron'],
    plugins: providers
  })
  const script = join(dir, 'launch.cjs')
  await writeFile(
    script,
    `
    const {app}=require('electron')
    app.setPath('appData',${JSON.stringify(join(dir, 'data'))})
    app.setPath('userData',${JSON.stringify(join(dir, 'data'))})
    app.on('browser-window-created',(_,w)=>{w.webContents.setBackgroundThrottling(false);w.show=()=>{}})
    require('./main/index.cjs')
  `
  )
  const instance = await _electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [script],
    env: {
      ...process.env,
      OUTREACH_TEST_STATE: join(dir, 'fixture.json'),
      OUTREACH_GMAIL_CLIENT_ID: '',
      OUTREACH_GMAIL_CLIENT_SECRET: '',
      OUTREACH_OUTLOOK_CLIENT_ID: ''
    }
  })
  try {
    const page = await instance.firstWindow()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.setViewportSize({ width: 1920, height: 1080 })
    return {
      child: instance.process(),
      errors,
      evaluate: (fn, arg) => page.evaluate(fn, arg),
      close: () => instance.close()
    }
  } catch (e) {
    await instance.close()
    throw e
  }
}
