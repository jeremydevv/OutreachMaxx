import { repo, platforms } from '../shared/site.js'

const api = repo.replace('https://github.com/', 'https://api.github.com/repos/')
const safeTag = /^[A-Za-z0-9][A-Za-z0-9._-]{0,126}$/
const semver = /^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/
const versionInName =
  /^OutreachMaxx[-_ ]v?(\d+\.\d+\.\d+(?:-(?:alpha|beta|rc|dev|preview)[.\d]*)?)[-_ .]/i

// Match the names produced by desktop packaging. A blockmap, updater manifest,
// debug build or source archive must never become an installer.
export function assetPlatform(name) {
  if (
    typeof name !== 'string' ||
    name.length > 180 ||
    !versionInName.test(name) ||
    !/^[\w. -]+$/.test(name) ||
    name.includes('..')
  )
    return null
  const tail = name.replace(versionInName, '').toLowerCase()
  if (/^linux[-_](?:x64|x86_64)\.appimage$/.test(tail)) return 'linux'
  if (tail === 'dmg' && /^outreachmaxx-[\w.-]+\.dmg$/i.test(name)) return 'mac'
  if (/^(?:mac(?:os)?[-_])?(?:arm64|aarch64)\.(?:zip|dmg)$/.test(tail)) return 'mac'
  if (
    /^(?:mac(?:os)?[-_])?(?:x64|x86_64|intel)\.(?:dmg)$/.test(tail) ||
    /^(?:mac(?:os)?[-_])(?:x64|x86_64|intel)\.zip$/.test(tail)
  )
    return 'macIntel'
  if (
    /^(?:win(?:dows)?[-_])?x64\.exe$/.test(tail) ||
    /^(?:win(?:dows)?[-_])x64\.zip$/.test(tail) ||
    /^setup(?:[-_ ]x64)?\.exe$/.test(tail)
  )
    return 'windows'
  return null
}

export function selectAssets(releases, environment) {
  const result = {}
  if (!Array.isArray(releases) || !['production', 'development'].includes(environment))
    return result
  const preview = environment === 'development'
  const candidates = releases.filter(
    (r) =>
      r?.draft === false &&
      r.prerelease === preview &&
      typeof r.tag_name === 'string' &&
      safeTag.test(r.tag_name) &&
      !r.tag_name.includes('..') &&
      (preview ||
        !/^(?:dev|preview|nightly)|[-.](?:rc|beta|alpha|dev|preview)/i.test(r.tag_name)) &&
      Number.isFinite(Date.parse(r.published_at)) &&
      Array.isArray(r.assets)
  )
  candidates.sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at))
  for (const r of candidates) {
    for (const asset of r.assets) {
      if (
        typeof asset?.name !== 'string' ||
        asset.state !== 'uploaded' ||
        !Number.isSafeInteger(asset.size) ||
        asset.size <= 0
      )
        continue
      const platform = assetPlatform(asset.name)
      if (!platform) continue
      const version = asset.name.match(versionInName)[1]
      const tagVersion = /^(?:desktop-)?v?(\d+\.\d+\.\d+(?:-[\w.-]+)?)$/.exec(r.tag_name)?.[1]
      if ((tagVersion && tagVersion !== version) || (!preview && version.includes('-'))) continue
      const tag = encodeURIComponent(r.tag_name)
      const url = repo + '/releases/download/' + tag + '/' + encodeURIComponent(asset.name)
      if (asset.browser_download_url && asset.browser_download_url !== url) continue
      const sha256 =
        typeof asset.digest === 'string' && asset.digest.match(/^sha256:([0-9a-f]{64})$/)?.[1]
      if (!sha256) continue
      const format = asset.name.split('.').at(-1).toUpperCase()
      const old = result[platform]
      if (old && (old.tag !== r.tag_name || old.format !== 'ZIP' || format === 'ZIP')) continue
      result[platform] = {
        source: 'github',
        version,
        format,
        name: asset.name,
        size: asset.size,
        sha256,
        url,
        tag: r.tag_name,
        published: r.published_at,
        notes: repo + '/releases/tag/' + tag
      }
    }
  }
  return result
}

export function validRelease(value) {
  return !!(
    value &&
    typeof value.key === 'string' &&
    /^releases\/[A-Za-z0-9_-][\w.-]*\/[A-Za-z0-9_-][\w.-]*\.(zip|dmg|exe|AppImage)$/.test(value.key) &&
    !value.key.includes('..') &&
    typeof value.version === 'string' &&
    safeTag.test(value.version) &&
    Number.isSafeInteger(value.size) &&
    value.size > 0 &&
    typeof value.sha256 === 'string' &&
    /^[a-f0-9]{64}$/.test(value.sha256)
  )
}
export async function manifest(env) {
  const object = await env.DOWNLOADS?.get('releases/latest.json')
  if (!object) return {}
  let data
  try {
    data = await object.json()
  } catch {
    return {}
  }
  const result = {}
  for (const p of Object.keys(platforms)) {
    const record = data?.[p]
    if (!validRelease(record)) continue
    const name = record.key.split('/').at(-1)
    if (assetPlatform(name) !== p) continue
    const version = record.version.replace(/^v/, '')
    if (
      !semver.test(version) ||
      (env.APP_ENV !== 'development' && (version.includes('-') || record.prerelease === true))
    )
      continue
    const preview = env.APP_ENV === 'development'
    if (record.channel && ![env.APP_ENV, preview ? 'preview' : 'stable'].includes(record.channel))
      continue
    if (record.prerelease !== undefined && record.prerelease !== preview) continue
    const embedded = name.match(versionInName)?.[1]
    if (embedded && embedded !== version) continue
    const head = await env.DOWNLOADS.head(record.key)
    if (
      !head ||
      head.size !== record.size ||
      (head.customMetadata?.sha256 && head.customMetadata.sha256 !== record.sha256)
    )
      continue
    result[p] = {
      source: 'r2',
      name,
      version,
      size: record.size,
      sha256: record.sha256,
      format: name.split('.').at(-1).toUpperCase(),
      key: record.key,
      url: '/downloads/' + p
    }
  }
  return result
}

// Fetch public metadata only. Never forward browser headers or follow an upstream redirect.
async function github(path) {
  const response = await fetch(api + path, {
    headers: { 'User-Agent': 'OutreachMaxx-Website', Accept: 'application/vnd.github+json' },
    redirect: 'manual',
    signal: AbortSignal.timeout(4000),
    cf: { cacheTtlByStatus: { '200-299': 180, 404: 30 }, cacheEverything: true }
  })
  if (!response.ok) {
    await response.body?.cancel()
    return null
  }
  return response.json()
}
export async function repository() {
  const project = await github('').catch(() => null)
  const stars = project?.stargazers_count
  return { stars: Number.isSafeInteger(stars) && stars >= 0 ? stars : null }
}
async function available(env) {
  if (!['production', 'development'].includes(env.APP_ENV)) throw Error('Release channel unavailable')
  const [bucket, feed] = await Promise.allSettled([
    manifest(env),
    github('/releases?per_page=100')
  ])
  const live = feed.status === 'fulfilled' && Array.isArray(feed.value)
  const releases = selectAssets(live ? feed.value : [], env.APP_ENV)
  if (bucket.status === 'rejected' && !live) throw new Error('Release storage unavailable')
  for (const [platform, record] of Object.entries(bucket.value ?? {})) {
    const other = releases[platform]
    if (!other || record.version.localeCompare(other.version, 'en', { numeric: true }) > 0)
      releases[platform] = record
  }
  // Published betas and release candidates use production accounts. Keep
  // them separate from stable downloads and from development builds.
  const prereleases =
    env.APP_ENV === 'production' && live
      ? selectAssets(
          feed.value.filter((r) => /^v\d+\.\d+\.\d+-(?:beta|rc)\.\d+$/.test(r?.tag_name)),
          'development'
        )
      : {}
  return {
    assets: releases,
    channel: env.APP_ENV === 'development' ? 'preview' : 'stable',
    live,
    ...(Object.keys(prereleases).length ? { prereleases } : {})
  }
}
export async function catalog(env) {
  const result = await available(env)
  for (const asset of Object.values(result.assets)) delete asset.key
  return result
}

export async function download(request, env, platform) {
  if (!Object.hasOwn(platforms, platform)) return new Response('Not found', { status: 404 })
  const release = (await available(env)).assets[platform]
  if (!release)
    return new Response('No release for this platform.', {
      status: 404,
      headers: { 'Cache-Control': 'no-store' }
    })
  if (release.source === 'github')
    return new Response(null, {
      status: 302,
      headers: { Location: release.url, 'Cache-Control': 'no-store' }
    })
  const range = request.method === 'GET' ? request.headers.get('Range') : null
  const invalidRange = () =>
    new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + release.size } })
  const opts = {}
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range)
    if (!match || (!match[1] && !match[2])) return invalidRange()
    const start = match[1] ? Number(match[1]) : Math.max(0, release.size - Number(match[2]))
    const end =
      match[1] && match[2] ? Math.min(release.size - 1, Number(match[2])) : release.size - 1
    if (!Number.isSafeInteger(start) || start >= release.size || end < start) return invalidRange()
    opts.range = { offset: start, length: end - start + 1 }
  }
  const object =
    request.method === 'HEAD'
      ? await env.DOWNLOADS.head(release.key)
      : await env.DOWNLOADS.get(release.key, opts)
  if (
    !object ||
    object.size !== release.size ||
    (object.customMetadata?.sha256 && object.customMetadata.sha256 !== release.sha256)
  )
    return new Response('Build unavailable.', { status: 503 })
  const headers = new Headers({
    'Content-Type': {
      DMG: 'application/x-apple-diskimage',
      EXE: 'application/vnd.microsoft.portable-executable',
      APPIMAGE: 'application/octet-stream',
      ZIP: 'application/zip'
    }[release.format],
    'Content-Disposition': 'attachment; filename="' + release.name + '"',
    'Cache-Control': 'no-store',
    'Accept-Ranges': 'bytes',
    ETag: object.httpEtag,
    'Content-Length': String(object.size)
  })
  if (object.range) {
    const length = object.range.length ?? Math.min(object.size, object.range.suffix)
    const offset = object.range.offset ?? object.size - length
    headers.set(
      'Content-Range',
      'bytes ' + offset + '-' + (offset + length - 1) + '/' + object.size
    )
    headers.set('Content-Length', String(length))
  }
  return new Response(request.method === 'HEAD' ? null : object.body, {
    status: object.range ? 206 : 200,
    headers
  })
}
