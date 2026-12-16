import { auth, authError } from './auth.js'
import { directory } from './directory.js'
import { catalog, download, repository } from './releases.js'
import { isAuth, origins, pageFile, routeFor } from '../shared/site.js'
export { validRelease, manifest } from './releases.js'

const security = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Strict-Transport-Security': 'max-age=31536000'
}
function secure(response, env, request) {
  const result = new Response(request.method === 'HEAD' ? null : response.body, response)
  for (const [k, v] of Object.entries(security)) result.headers.set(k, v)
  if (response.status >= 300 && response.status < 400)
    result.headers.set('Referrer-Policy', 'no-referrer')
  const path = new URL(request.url).pathname
  const personal =
    isAuth(path) ||
    isAuth(routeFor(path)) ||
    path.startsWith('/api/') ||
    path.startsWith('/downloads/')
  if (personal || env.APP_ENV !== 'production' || result.status >= 400)
    result.headers.set('X-Robots-Tag', 'noindex, nofollow')
  if (personal) {
    result.headers.set('Referrer-Policy', 'no-referrer')
    result.headers.set('Cache-Control', 'private, no-store')
  }
  if (result.headers.get('Content-Type')?.toLowerCase().startsWith('text/html')) {
    // Keep edge transformations and injected scripts out of the hydrated
    // document, particularly on redirect and desktop authorization pages.
    result.headers.append('Cache-Control', 'no-transform')
  } else if (response.ok && /^\/app\/[a-z-]+\.(?:gif|webp|svg)$/.test(path)) {
    result.headers.set('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400')
  } else if (response.ok && /^\/assets\/[\w-]+-[\w-]{8}\.(?:js|css|woff2?)$/.test(path)) {
    result.headers.set('Cache-Control', 'public, max-age=31536000, immutable')
  }
  return result
}
const json = (data, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } })

export async function handle(request, env) {
  const url = new URL(request.url)
  const path = url.pathname
  const origin = origins[env.APP_ENV]
  const alias = env.APP_ENV === 'production' && url.hostname === 'www.outreachmaxx.org'
  const upgrade = url.protocol === 'http:' && origin && url.hostname === new URL(origin).hostname
  if (alias || upgrade) {
    // Only the declared HTTPS origin accepts account data. No write, callback
    // query, request body or desktop fragment is forwarded during an upgrade.
    if (
      !['GET', 'HEAD'].includes(request.method) ||
      path.startsWith('/api/') ||
      path === '/account/callback'
    )
      return json({ error: 'Use the official HTTPS site.' }, 403)
    const destination = new URL(origin)
    const page = routeFor(path)
    destination.pathname = page === '/404' ? path : page
    const personal = isAuth(path) || isAuth(page)
    return new Response(null, {
      status: 308,
      headers: {
        Location: destination.href + (personal ? '#' : ''),
        'Referrer-Policy': 'no-referrer',
        'Cache-Control': personal ? 'no-store' : 'public, max-age=3600'
      }
    })
  }
  if (path.startsWith('/api/directory/')) return directory(request, env)
  const authentication = await auth(request, env)
  if (authentication) return authentication
  if (!['GET', 'HEAD'].includes(request.method))
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } })
  if (path === '/health') return json({ ok: true, environment: env.APP_ENV })
  if (path === '/api/releases') return json((await catalog(env)).assets)
  if (path === '/api/catalog') return json(await catalog(env))
  if (path === '/api/github') return json(await repository())
  if (path.startsWith('/api/')) return json({ error: 'Not found' }, 404)
  if (path.startsWith('/downloads/') && path !== '/downloads/')
    return download(request, env, path.slice('/downloads/'.length))
  if (env.APP_ENV !== 'production' && path === '/robots.txt')
    return new Response('User-agent: *\nDisallow: /\n', {
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    })
  if (env.APP_ENV !== 'production' && path === '/sitemap.xml')
    return new Response(null, { status: 404 })

  const page = routeFor(path)
  if (
    page === '/404' &&
    (/^\/(?:app|assets)\//.test(path) ||
      ['/icon.png', '/robots.txt', '/sitemap.xml'].includes(path))
  )
    return env.ASSETS.fetch(request)
  // Serve auth handoffs in place: never forward a fragment to another origin.
  if (
    page !== '/404' &&
    path !== page &&
    !isAuth(path) &&
    !['/privacy/', '/terms/'].includes(path)
  ) {
    return new Response(null, { status: 308, headers: { Location: page } })
  }
  url.pathname = pageFile(page, env.APP_ENV)
  url.search = ''
  const response = await env.ASSETS.fetch(new Request(url, request))
  if (page !== '/404') return response
  const headers = new Headers(response.headers)
  headers.set('Cache-Control', 'no-store')
  return new Response(response.body, { status: 404, headers })
}
export default {
  async fetch(request, env) {
    try {
      return secure(await handle(request, env), env, request)
    } catch {
      return secure(
        authError(request) ||
          new Response('Temporarily unavailable. Please try again.', {
            status: 503,
            headers: { 'Cache-Control': 'no-store' }
          }),
        env,
        request
      )
    }
  }
}
