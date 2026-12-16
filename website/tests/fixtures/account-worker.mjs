import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { origins } from '../../shared/site.js'

export async function localWorker(environment = 'development') {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('./edge-app.js', import.meta.url))],
    bundle: true,
    platform: 'browser',
    format: 'esm',
    write: false
  })
  const runtime = new Miniflare({
    logRequests: false,
    workers: [
      {
        config: {
          name: 'website-test-' + environment,
          compatibilityDate: '2026-11-13',
          env: {
            APP_ENV: { type: 'text', value: environment },
            AUTH_DB: { type: 'd1', name: 'local-accounts-' + environment },
            GOOGLE_ACCOUNT_CLIENT_ID: { type: 'text', value: 'fixture' },
            GOOGLE_ACCOUNT_CLIENT_SECRET: { type: 'text', value: 'fixture' }
          },
          manifest: {
            mainModule: 'index.js',
            modules: { 'index.js': { type: 'esm', contents: bundle.outputFiles[0].text } }
          }
        }
      }
    ]
  })
  try {
    const db = await runtime.getD1Database('AUTH_DB')
    const migration = await readFile(
      new URL('../../migrations/0001_accounts.sql', import.meta.url),
      'utf8'
    )
    for (const statement of migration.trim().split(/;\s*(?=CREATE\s)/))
      await db.prepare(statement).run()
    const origin = origins[environment]
    const send = (path, opts = {}) =>
      runtime.dispatchFetch(new URL(path, origin).href, { ...opts, redirect: 'manual' })
    const post = (path, body, extra = {}) =>
      send('/api/auth/' + path, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json', ...extra },
        body: JSON.stringify(body)
      })
    return { db, origin, send, post, close: () => runtime.dispose() }
  } catch (e) {
    await runtime.dispose()
    throw e
  }
}

export function callbackURL(googleURL, mode = 'success') {
  const params = new URL(googleURL).searchParams
  const callback = new URL(params.get('redirect_uri'))
  callback.searchParams.set('state', params.get('state'))
  if (mode === 'cancel') callback.searchParams.set('error', 'access_denied')
  else
    callback.searchParams.set(
      'code',
      [params.get('nonce'), params.get('code_challenge'), mode].join('.')
    )
  return callback
}
