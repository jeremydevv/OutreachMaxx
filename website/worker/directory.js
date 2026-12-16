import { authorize, challenge, signal } from './directory-trust.js'
import { identity } from './auth.js'
import { bounded, confirmProfile, exact, publicFields } from './faculty-source.js'
const encoder = new TextEncoder()
const reply = (value, status = 200) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } })
const invalid = () => reply({ error: 'Invalid directory request.' }, 400)
const normalize = (s) => s.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ')
const words = (s) =>
  [...new Set(normalize(s).match(/[\p{L}\p{N}]{3,42}/gu) || [])].filter(
    (s) =>
      !['the', 'for', 'and', 'with', 'from', 'that', 'public', 'university', 'college'].includes(s)
  )
const when = () => Math.floor(Date.now() / 1000)
const idPattern = /^[a-f0-9]{64}$/
const timeToLive = 30 * 86400

async function keyed(secret) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  return async (scope, value) => {
    const bytes = await crypto.subtle.sign(
      'HMAC',
      key,
      encoder.encode('directory/v1/' + scope + '/' + JSON.stringify(value))
    )
    return [...new Uint8Array(bytes)].map((x) => x.toString(16).padStart(2, '0')).join('')
  }
}
async function quota(db, hash, owner, action, now, limit, window = 60) {
  const id = await hash('limit', [owner, action, Math.floor(now / window)])
  const row = await db
    .prepare(
      'INSERT INTO directory_limits(id,hits,expires) VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET hits=hits+1 RETURNING hits'
    )
    .bind(id, now + window * 2)
    .first()
  return row.hits <= limit
}
async function sweep({ AUTH_DB: db, FACULTY: bucket }, now) {
  // Bounded cleanup runs on directory traffic. Reads also enforce expiration.
  await db.batch([
    db.prepare('DELETE FROM directory_limits WHERE expires<=?').bind(now),
    db.prepare('DELETE FROM directory_challenges WHERE expires<=?').bind(now),
    db.prepare('DELETE FROM directory_events WHERE at<=?').bind(now - 7 * 86400),
    db.prepare('DELETE FROM directory_holds WHERE expires<=?').bind(now),
    db.prepare('DELETE FROM directory_devices WHERE last_seen<=?').bind(now - 180 * 86400),
    db
      .prepare(
        'DELETE FROM directory_contributions WHERE rowid IN (SELECT rowid FROM directory_contributions WHERE expires<=? LIMIT 40)'
      )
      .bind(now),
    db
      .prepare(
        'DELETE FROM directory_profiles WHERE id IN (SELECT id FROM directory_profiles WHERE expires<=? LIMIT 40)'
      )
      .bind(now)
  ])
  const { results } = await db.prepare('SELECT object_key FROM directory_retired LIMIT 50').all()
  if (!results.length) return
  const keys = results.map((row) => row.object_key)
  await bucket.delete(keys)
  await db
    .prepare(
      'DELETE FROM directory_retired WHERE object_key IN (' + keys.map(() => '?').join(',') + ')'
    )
    .bind(...keys)
    .run()
}
const fingerprint = (hash, { name, email, role, org, website, area }) =>
  hash('facts', [name, email, role, org, website, area])
async function read(bucket, rows, hash) {
  const list = await Promise.all(
    rows.map(async (row) => {
      const file = await bucket.get(row.object_key)
      if (!file || file.size > 5000) return null
      const item = await file.json().catch(() => null)
      if (!item || item.id !== row.id || (await fingerprint(hash, item)) !== row.record_hash)
        return null
      const { name, email, website, org, role, area, id } = item
      return {
        name,
        email,
        website,
        org,
        role,
        area,
        id,
        checkedAt: new Date(row.checked_at * 1000).toISOString(),
        review: row.paused ? 'paused' : row.reviewed_at ? 'published' : 'pending'
      }
    })
  )
  return list.filter(Boolean)
}
async function publish(env, ctx, device, person, now) {
  const { hash, owner } = ctx
  const db = env.AUTH_DB,
    bucket = env.FACULTY
  const mailbox = await hash('mailbox', person.email)
  const parts = normalize(person.name)
    .replace(/^(?:dr|prof|professor)\.?\s+/, '')
    .split(' ')
  if (parts.length < 2) return
  const id = await hash('profile', [parts[0], parts.at(-1), person.email])
  // A mailbox cannot be claimed under two names. Suppression stops re-listing.
  const blocked = await db
    .prepare(
      'SELECT 1 AS blocked FROM directory_suppressed WHERE mailbox=? UNION ALL SELECT 1 FROM directory_profiles WHERE mailbox=? AND id<>? LIMIT 1'
    )
    .bind(mailbox, mailbox, id)
    .first()
  if (blocked) return { rejection: 'blocked-mailbox' }
  const profile = await confirmProfile(person)
  if (!profile) return { rejection: 'unverified-page' }
  const recordHash = await fingerprint(hash, profile)
  const item = { ...profile, id, checkedAt: new Date(now * 1000).toISOString() }
  const values = new Map()
  for (const [field, weight] of [
    ['name', 5],
    ['org', 4],
    ['area', 4],
    ['role', 2]
  ])
    for (const word of words(item[field])) if (!values.has(word)) values.set(word, weight)
  const index = await Promise.all(
    [...values].slice(0, 28).map(async ([token, weight]) => [await hash('term', token), weight])
  )
  if (!index.length) return
  // Even a second owner with a valid device cannot silently change reviewed facts.
  // The conflict predicate protects the initial record in concurrent submissions.
  // Write each attempt to its own key. Deleting an old object can never delete
  // a simultaneous re-verification. D1 moves all references in one transaction.
  const key = 'faculty/v1/' + id + '/' + crypto.randomUUID()
  const ttl = now + timeToLive
  await bucket.put(key, JSON.stringify(item), {
    httpMetadata: { contentType: 'application/json', cacheControl: 'private, no-store' }
  })
  try {
    const result = await db.batch([
      db
        .prepare(
          'INSERT INTO directory_profiles(id,mailbox,object_key,checked_at,expires,record_hash) SELECT ?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM directory_suppressed WHERE mailbox=?) AND (EXISTS(SELECT 1 FROM directory_contributions WHERE owner=? AND profile=?) OR (SELECT COUNT(*) FROM directory_contributions WHERE owner=? AND expires>?)<32) ON CONFLICT(id) DO UPDATE SET object_key=excluded.object_key,checked_at=excluded.checked_at,expires=excluded.expires WHERE directory_profiles.record_hash=excluded.record_hash RETURNING id,reviewed_at'
        )
        .bind(id, mailbox, key, now, ttl, recordHash, mailbox, owner, id, owner, now),
      db
        .prepare(
          'DELETE FROM directory_terms WHERE profile=? AND EXISTS(SELECT 1 FROM directory_profiles WHERE object_key=?)'
        )
        .bind(id, key),
      db
        .prepare(
          'WITH incoming(term,weight) AS (VALUES ' +
            index.map(() => '(?,?)').join(',') +
            ') INSERT INTO directory_terms(term,profile,weight) SELECT incoming.term,p.id,incoming.weight FROM incoming CROSS JOIN directory_profiles p WHERE p.object_key=?'
        )
        .bind(...index.flat(), key),
      db
        .prepare(
          'INSERT INTO directory_contributions(owner,profile,expires,device) SELECT ?,id,?,? FROM directory_profiles WHERE object_key=? ON CONFLICT(owner,profile) DO UPDATE SET expires=excluded.expires,device=excluded.device'
        )
        .bind(owner, ttl, device, key)
    ])
    if (result[0].results?.length)
      return { ...item, review: result[0].results[0].reviewed_at ? 'published' : 'pending' }
  } catch (error) {
    // A response can be lost after a commit. Only remove an unreferenced key.
    const committed = await db
      .prepare('SELECT reviewed_at FROM directory_profiles WHERE object_key=?')
      .bind(key)
      .first()
    if (committed) return { ...item, review: committed.reviewed_at ? 'published' : 'pending' }
    await bucket.delete(key)
    throw error
  }
  await bucket.delete(key)
  return { rejection: 'conflict-or-cap' }
}

export async function directory(request, env) {
  const url = new URL(request.url)
  const action = url.pathname.slice('/api/directory/'.length)
  if (!['challenge', 'publish', 'withdraw', 'search', 'mine'].includes(action))
    return reply({ error: 'Unknown action.' }, 404)
  if (request.method !== 'POST') return reply({ error: 'POST required.' }, 405)
  const origin =
    env.APP_ENV === 'development' ? 'https://dev.outreachmaxx.org' : 'https://outreachmaxx.org'
  if (
    url.origin !== origin ||
    url.search ||
    request.headers.get('Origin') !== origin ||
    request.headers.get('Content-Type')?.split(';')[0] !== 'application/json'
  )
    return reply({ error: 'Invalid origin or content type.' }, 403)
  const db = env.AUTH_DB
  if (
    !db ||
    !env.FACULTY ||
    typeof env.DIRECTORY_SECRET !== 'string' ||
    env.DIRECTORY_SECRET.length < 32
  )
    return reply({ error: 'Directory unavailable.' }, 503)
  if (!/^Bearer [A-Za-z0-9_-]{43}$/.test(request.headers.get('Authorization') || ''))
    return reply({ error: 'Sign in first.' }, 401)
  const user = await identity(request, env, 'desktop')
  if (!user) return reply({ error: 'Sign in first.' }, 401)
  const hash = await keyed(env.DIRECTORY_SECRET)
  const owner = await hash('owner', user.account)
  const now = when()
  const ctx = { db, hash, owner, origin, session: user.hash, now }
  const writing = action === 'publish' || action === 'challenge'
  const limit = { publish: 12, challenge: 24, search: 12, mine: 30, withdraw: 30 }[action]
  if (!(await quota(db, hash, owner, action, now, limit, writing ? 3600 : 60)))
    return reply({ error: 'Request limit reached.' }, 429)
  if (writing) {
    const edge = request.headers.get('CF-Connecting-IP')
    if (edge && !(await quota(db, hash, edge, 'edge-' + action, now, 120, 3600)))
      return reply({ error: 'Request limit reached.' }, 429)
  }
  let input, raw
  try {
    raw = await bounded(request, 12000)
    input = JSON.parse(raw)
  } catch {
    return invalid()
  }
  if (action === 'challenge') {
    const result = await challenge(ctx, input)
    if (result.reason) return reply({ error: result.reason }, result.status)
    return reply(result)
  }
  if (action === 'publish') {
    if (
      !exact(input, ['people']) ||
      !Array.isArray(input.people) ||
      !input.people.length ||
      input.people.length > 5
    )
      return invalid()
    const rows = input.people.map(publicFields)
    if (rows.some((row) => !row) || new Set(rows.map((r) => r.email)).size !== rows.length)
      return invalid()
    const proof = await authorize(ctx, request, raw)
    if (proof.reason) return reply({ error: proof.reason }, proof.status)
    if (!(await quota(db, hash, proof.device, 'device-publish', now, 18, 3600))) {
      await signal(ctx, 'device-volume', proof.device)
      return reply({ error: 'sharing_paused' }, 429)
    }
    const items = []
    const answers = await Promise.allSettled(
      rows.map((person) => publish(env, ctx, proof.device, person, now))
    )
    const rejected = new Set()
    for (const answer of answers) {
      if (answer.status !== 'fulfilled' || !answer.value) continue
      if (answer.value.rejection) rejected.add(answer.value.rejection)
      else items.push(answer.value)
    }
    // One event per request. A batch of five is not five individual strikes.
    if (rejected.size) await signal(ctx, [...rejected][0], proof.device)
    await sweep(env, now)
    if (answers.every((a) => a.status === 'rejected'))
      return reply({ error: 'Directory unavailable.' }, 503)
    return reply({ items, rejected: rows.length - items.length })
  }
  if (action === 'withdraw') {
    if (
      !exact(input, ['ids']) ||
      !Array.isArray(input.ids) ||
      !input.ids.length ||
      input.ids.length > 20 ||
      !input.ids.every((id) => typeof id === 'string' && idPattern.test(id))
    )
      return invalid()
    const placeholders = input.ids.map(() => '?').join(',')
    await db.batch([
      db
        .prepare(
          'DELETE FROM directory_contributions WHERE owner=? AND profile IN (' + placeholders + ')'
        )
        .bind(owner, ...input.ids),
      db
        .prepare(
          'DELETE FROM directory_profiles WHERE id IN (' +
            placeholders +
            ') AND NOT EXISTS(SELECT 1 FROM directory_contributions c WHERE c.profile=directory_profiles.id AND c.expires>?)'
        )
        .bind(...input.ids, now)
    ])
    await sweep(env, now)
    return reply({ items: [] })
  }
  await sweep(env, now)
  if (action === 'mine') {
    if (!exact(input, [])) return invalid()
    const { results } = await db
      .prepare(
        'SELECT p.id,p.object_key,p.record_hash,p.reviewed_at,p.checked_at,EXISTS(SELECT 1 FROM directory_holds h WHERE h.subject IN (c.owner,c.device) AND h.expires>?) AS paused FROM directory_profiles p JOIN directory_contributions c ON p.id=c.profile WHERE owner=? AND p.expires>? AND c.expires>? ORDER BY p.checked_at DESC,p.id LIMIT 32'
      )
      .bind(now, owner, now, now)
      .all()
    // Leave room for edge subrequests by loading a bounded number at once.
    const items = []
    for (let i = 0; i < results.length; i += 10)
      items.push(...(await read(env.FACULTY, results.slice(i, i + 10), hash)))
    return reply({ items })
  }
  if (
    !exact(input, ['query', 'limit']) ||
    typeof input.query !== 'string' ||
    input.query.length > 100 ||
    /[@\r\n]|:\/\//.test(input.query) ||
    !Number.isInteger(input.limit) ||
    input.limit < 1 ||
    input.limit > 20
  )
    return invalid()
  const tokens = words(input.query)
  if (!tokens.length || tokens.length > 8) return invalid()
  const keys = await Promise.all(tokens.map((word) => hash('term', word)))
  const { results } = await db
    .prepare(
      'SELECT p.id,p.object_key,p.record_hash,p.reviewed_at,p.checked_at,COUNT(*) AS matches,SUM(t.weight) AS rank FROM directory_profiles p JOIN directory_terms t ON t.profile=p.id WHERE p.reviewed_at IS NOT NULL AND p.expires>? AND t.term IN (' +
        keys.map(() => '?').join(',') +
        ') AND EXISTS(SELECT 1 FROM directory_contributions c WHERE c.profile=p.id AND c.expires>? AND c.device IS NOT NULL AND NOT EXISTS(SELECT 1 FROM directory_holds h WHERE h.subject IN(c.owner,c.device) AND h.expires>?)) GROUP BY p.id HAVING COUNT(*)>=? ORDER BY matches DESC,rank DESC,p.checked_at DESC,p.id LIMIT ?'
    )
    .bind(now, ...keys, now, now, Math.ceil(keys.length * 0.7), input.limit)
    .all()
  return reply({ items: await read(env.FACULTY, results, hash) })
}
