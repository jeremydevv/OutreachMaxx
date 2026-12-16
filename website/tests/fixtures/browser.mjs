import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { extname, resolve, sep } from 'node:path'
import { chromium, webkit } from 'playwright'
import { localWorker, callbackURL } from './account-worker.mjs'

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain',
  '.xml': 'application/xml'
}
const dist = fileURLToPath(new URL('../../dist/', import.meta.url))
export async function launch() {
  const options = { proxy: { server: 'http://127.0.0.1:1' } }
  if (process.env.BROWSER === 'webkit') return webkit.launch(options)
  return chromium.launch({ ...options, channel: process.env.CHANNEL || undefined })
}

// Intercept every browser request. Run the real Worker in workerd, serving the
// exact production build in place of the ASSETS binding. No third-party page,
// OAuth credential, remote database, real cookie, or outbound network is needed.
export async function browserFixture(
  browser,
  environment,
  phone = false,
  javaScriptEnabled = true
) {
  const worker = await localWorker(environment)
  const origin = worker.origin
  const context = await browser.newContext({
    javaScriptEnabled,
    hasTouch: phone,
    isMobile: phone,
    serviceWorkers: 'block',
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 960 },
    reducedMotion: 'reduce',
    locale: 'en-US'
  })
  const errors = []
  const paths = []
  const options = { offlineCatalog: false, failedSession: false }
  await context.route('**/*', async (route) => {
    try {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin === 'https://accounts.google.com' && url.pathname === '/o/oauth2/v2/auth') {
        assert.equal(url.searchParams.get('redirect_uri'), origin + '/account/callback')
        const action = (mode) => callbackURL(url, mode).href.replaceAll('&', '&amp;')
        return await route.fulfill({
          contentType: 'text/html',
          body:
            '<!doctype html><title>Local identity fixture</title><a href="' +
            action('success') +
            '">Test approval</a><a href="' +
            action('cancel') +
            '">Test cancellation</a>'
        })
      }
      if (url.origin !== origin) throw Error('Unexpected outbound browser request')
      paths.push(url.pathname)
      if (
        (options.offlineCatalog && url.pathname === '/api/catalog') ||
        (options.failedSession && url.pathname === '/api/auth/session')
      ) {
        return await route.fulfill({ status: 503, json: { error: 'Unavailable' } })
      }
      const headers = await request.allHeaders()
      // Intercepted WebKit requests omit the cookie header. Read only the
      // cookies created for this isolated origin by the Worker's responses.
      if (!headers.cookie && process.env.BROWSER === 'webkit')
        headers.cookie = (await context.cookies(url.href))
          .map((c) => c.name + '=' + c.value)
          .join('; ')
      const response = await worker.send(url, {
        method: request.method(),
        headers,
        body: request.postDataBuffer() ?? undefined
      })
      const result = Object.fromEntries(response.headers)
      const file = result['x-test-file']
      delete result['x-test-file']
      delete result['content-length']
      delete result['content-encoding']
      if (response.headers.getSetCookie().length > 1) {
        // Playwright route.fulfill represents each header once. Deliver the
        // browser session normally and remove the consumed, short-lived cookie.
        result['set-cookie'] = response.headers
          .getSetCookie()
          .find((c) => c.startsWith('__Host-outreach-session='))
        await context.clearCookies({ name: '__Host-outreach-oauth' })
      }
      let body
      if (file) {
        const path = resolve(dist, '.' + file)
        assert.ok(path.startsWith(dist) && !file.includes('..' + sep))
        body = await readFile(path)
        result['content-type'] = mime[extname(path)] || 'application/octet-stream'
      } else body = Buffer.from(await response.arrayBuffer())
      // Playwright does not consistently intercept a redirect's second request
      // in WebKit or Chromium's headless shell. Use a new browser navigation
      // for each hop. The Worker tests assert the real status and Location.
      if (result.location && response.status >= 300 && response.status < 400) {
        const location = new URL(result.location, url)
        assert.ok([origin, 'https://accounts.google.com'].includes(location.origin))
        delete result.location
        result['content-type'] = 'text/html; charset=utf-8'
        await route.fulfill({
          status: 200,
          headers: result,
          body:
            '<!doctype html><meta http-equiv="refresh" content="0;url=' +
            location.href.replaceAll('&', '&amp;') +
            '">'
        })
        return
      }
      await route.fulfill({ status: response.status, headers: result, body })
    } catch (e) {
      errors.push(e.name + ' ' + e.message.slice(0, 110))
      await route.abort().catch(() => {})
    }
  })
  const page = await context.newPage()
  page.setDefaultTimeout(6500)
  page.on('pageerror', (error) => errors.push(error.name + ' ' + error.message.slice(0, 110)))
  page.on('console', (m) => {
    if (
      m.type() === 'error' &&
      /Content Security Policy|Hydration|React error|uncaught/i.test(m.text())
    )
      errors.push('Browser policy or rendering error')
  })
  const go = async (path) => {
    const response = await page.goto(origin + path, { waitUntil: 'load' })
    if (javaScriptEnabled && path.startsWith('/desktop/') && path.includes('#'))
      await page.waitForFunction(() => !location.hash)
    await page.evaluate(() => document.fonts.ready)
    if (javaScriptEnabled) await page.waitForFunction(() => !document.querySelector('.spinner'))
    return response
  }
  return {
    origin,
    page,
    context,
    worker,
    errors,
    paths,
    go,
    options,
    async close() {
      await context.close()
      await worker.close()
    }
  }
}
