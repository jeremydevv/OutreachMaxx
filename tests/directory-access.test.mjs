import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { build } from 'esbuild'

// Exercise the packaged channel check and the real signer availability check.
// No system credential store, local workspace or directory request is allowed.
async function catalog(t, development, helper) {
  const forbidden = t.mock.fn(() =>
    assert.fail('Catalog access was not stopped at the build boundary')
  )
  const existsSync = t.mock.fn(() => helper)
  const fixtures = {
    electron: {
      app: { isPackaged: true, getName: () => 'OutreachMaxx Desktop' },
      shell: { openExternal: forbidden }
    },
    'node:fs': { existsSync },
    'node:child_process': { execFile: forbidden },
    './credentials': { readCredentials: forbidden, updateCredentials: forbidden },
    './desk-service': { withSpaceStore: forbidden },
    './spaces-store': { evidenceFor: forbidden }
  }
  const { outputFiles } = await build({
    entryPoints: ['src/main/spaces-directory.ts'],
    outfile: 'src/main/spaces-directory.cjs',
    platform: 'node',
    bundle: true,
    format: 'cjs',
    write: false,
    external: Object.keys(fixtures),
    define: {
      __OUTREACH_DEVELOPMENT__: String(development),
      'process.platform': '"darwin"',
      'process.resourcesPath': '"/Resources"'
    }
  })
  const require = createRequire(import.meta.url)
  const module = { exports: {} }
  new Function('module', 'require', 'fetch', outputFiles[0].text)(
    module,
    (name) => fixtures[name] ?? require(name),
    forbidden
  )
  t.after(() => assert.equal(forbidden.mock.callCount(), 0))
  return { ...module.exports, existsSync }
}

test('production blocks every catalog operation before probing the helper, credentials or browser', async (t) => {
  const { directoryAccess, sharedDirectory, existsSync } = await catalog(t, false, true)
  assert.equal(directoryAccess(), undefined)
  for (const action of [
    'access',
    'enable',
    'disable',
    'mine',
    'search',
    'publish',
    'withdraw',
    'policy'
  ]) {
    await assert.rejects(
      sharedDirectory({ action, page: 'terms', device: true }),
      /shared directory is unavailable/
    )
  }
  assert.equal(existsSync.mock.callCount(), 0)
})

test('development without the signing helper rejects enrollment and submissions before account lookup', async (t) => {
  const { directoryAccess, sharedDirectory } = await catalog(t, true, false)
  assert.equal(directoryAccess(), 'search')
  await assert.rejects(
    sharedDirectory({ action: 'enable', device: true }),
    /hardware-backed signing key/
  )
  await assert.rejects(
    sharedDirectory({ action: 'publish', people: [] }),
    /hardware-backed signing key/
  )
  assert.equal((await catalog(t, true, true)).directoryAccess(), 'publish')
})
