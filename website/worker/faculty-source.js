// Only accept a small public record and independently confirm it on its
// original institutional website. Never trust a client's hash or biography.
const compact = (value) => value.replace(/\s+/g, ' ').trim()
const lower = (value) => compact(value.normalize('NFKC')).toLowerCase()
const campus = /(?:^|\.)([a-z0-9-]+\.(?:edu|ac\.[a-z]{2}|edu\.[a-z]{2}))$/
const mail = /[a-z0-9._+-]+@(?:[a-z0-9-]+\.)+[a-z]{2,}/gi
const profession =
  /\b(?:professor|lecturer|researcher|scientist|fellow|instructor|faculty|investigator|director|chair|dean|postdoc|postdoctoral)\b/i
export const exact = (value, keys) =>
  !!value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((k) => Object.hasOwn(value, k))
const clean = (v, max) =>
  typeof v === 'string' &&
  v.length >= 2 &&
  v.length <= max &&
  v === compact(v) &&
  !/[<>{}@\\/:=]|\p{C}/u.test(v)

export function publicFields(row) {
  if (!exact(row, ['name', 'org', 'email', 'role', 'website'])) return
  const { name, org, email, role, website } = row
  if (
    !clean(name, 100) ||
    !clean(org, 160) ||
    !clean(role, 100) ||
    !/^[\p{L}\p{M} .'’,-]+$/u.test(name) ||
    !name.includes(' ') ||
    !profession.test(role) ||
    typeof email !== 'string' ||
    email.length > 220 ||
    !/^[a-z0-9._+-]+@(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(email) ||
    typeof website !== 'string' ||
    website.length > 800 ||
    /[?#@\\]|\p{C}|%(?:0[ad]|40|2f|5c|3f)/iu.test(website)
  )
    return
  let url
  try {
    url = new URL(website)
  } catch {
    return
  }
  const root = url.hostname.match(campus)?.[1]
  if (
    !root ||
    url.protocol !== 'https:' ||
    url.port ||
    url.password ||
    url.username ||
    url.pathname === '/' ||
    /(?:^|\/)(?:login|logout|unsubscribe|confirm|verify|download|redirect|admin|auth|account|action|api|remove|delete|reset)(?:\/|$)/i.test(
      url.pathname
    ) ||
    email.toLowerCase().split('@')[1].match(campus)?.[1] !== root
  )
    return
  return { name, org, role, email: email.toLowerCase(), website: url.href }
}

export async function bounded(input, max) {
  if (!input.body || Number(input.headers.get('content-length')) > max) throw Error('Invalid size')
  const reader = input.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let total = 0,
    html = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > max) throw Error('Invalid size')
      html += decoder.decode(value, { stream: true })
    }
    return html + decoder.decode()
  } finally {
    await reader.cancel().catch(() => {})
  }
}

function has(haystack, needle) {
  const normalized = (value) =>
    ' ' +
    lower(value)
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
      .trim() +
    ' '
  return normalized(haystack).includes(normalized(needle))
}
export async function confirmProfile(person) {
  const source = await fetch(person.website, {
    redirect: 'manual',
    signal: AbortSignal.timeout(8500),
    headers: { Accept: 'text/html', 'User-Agent': 'OutreachMaxx faculty directory verification' }
  })
  // A campus outage or refusal isn't evidence of contributor misconduct.
  if ([401, 403, 408, 429].includes(source.status) || source.status >= 500)
    throw Error('Source unavailable')
  if (
    source.status !== 200 ||
    !/^text\/html\b/i.test(source.headers.get('content-type') || '') ||
    /noindex|none|nosnippet/i.test(source.headers.get('x-robots-tag') || '')
  )
    return
  const html = await bounded(source, 1_500_000)
  let skip = 0,
    blocked = false,
    page = '',
    scanned = 0
  const open = new Set(),
    candidates = []
  const rewriter = new HTMLRewriter()
    .on('*', {
      element(el) {
        const tag = el.tagName
        if (
          tag === 'meta' &&
          /^(?:robots|googlebot)$/i.test(el.getAttribute('name') || '') &&
          /none|noindex|nosnippet/i.test(el.getAttribute('content') || '')
        )
          blocked = true
        if (
          [
            'area',
            'base',
            'br',
            'col',
            'embed',
            'hr',
            'img',
            'input',
            'link',
            'meta',
            'param',
            'source',
            'track',
            'wbr'
          ].includes(tag)
        ) {
          if (!skip && (tag === 'br' || tag === 'hr')) append(' ')
          return
        }
        if (
          [
            'script',
            'style',
            'template',
            'noscript',
            'svg',
            'form',
            'textarea',
            'iframe',
            'object'
          ].includes(tag) ||
          el.hasAttribute('hidden') ||
          el.getAttribute('aria-hidden') === 'true' ||
          /display:\s*none|visibility:\s*hidden/i.test(el.getAttribute('style') || '')
        ) {
          skip++
          el.onEndTag(() => {
            skip--
          })
          return
        }
        if (skip || blocked) return
        if (tag === 'a') {
          append(' ')
          const href = el.getAttribute('href') || ''
          if (/^mailto:/i.test(href))
            for (const group of open)
              if (group.mail.length < 500) group.mail += ' ' + href.split('?')[0].slice(7, 250)
        }
        if (!['span', 'a', 'i', 'em', 'strong', 'b'].includes(tag)) append(' ')
        if (
          !['main', 'article', 'tr', 'li', 'section', 'body', 'address'].includes(tag) &&
          !(
            tag === 'div' &&
            /faculty|profile|person|directory|researcher|bio|member|staff|contact|card/i.test(
              el.getAttribute('class') || ''
            )
          )
        )
          return
        if (open.size > 15 || ++scanned > 3000) {
          blocked = true
          return
        }
        // A single faculty article may put its heading and contact information
        // in separate sections. Never join neighboring cards or multiple pairs.
        const classes = (el.getAttribute('class') || '').trim().toLowerCase()
        const parent = [...open].at(-1)
        const section =
          tag === 'div' && parent?.tag === 'article' && /^profile-(header|body)$/.test(classes)
        const block = {
          tag,
          classes,
          text: '',
          mail: '',
          containsCard: false,
          sections: [],
          inSection: section || parent?.inSection
        }
        if (section) parent.sections.push(block)
        if (
          tag === 'article' ||
          tag === 'tr' ||
          /\b(?:person|faculty|researcher|member|staff|profile|card)\b/i.test(classes)
        )
          for (const group of open) if (!section || group !== parent) group.containsCard = true
        open.add(block)
        el.onEndTag(() => {
          open.delete(block)
          if (block.containsCard || block.text.length > 16000 || block.mail.length >= 500) return
          if (block.inSection) {
            append(' ')
            return
          }
          if (block.sections.length) {
            const [header, body] = block.sections
            if (
              block.sections.length !== 2 ||
              header.classes !== 'profile-header' ||
              body.classes !== 'profile-body' ||
              !has(header.text, person.name) ||
              !has(header.text, person.role) ||
              !(body.text + ' ' + body.mail).toLowerCase().match(mail)?.includes(person.email)
            )
              return
          }
          const addresses = new Set((block.text + ' ' + block.mail).toLowerCase().match(mail) || [])
          if (
            addresses.size === 1 &&
            addresses.has(person.email) &&
            has(block.text, person.name) &&
            has(block.text, person.role)
          )
            candidates.push(compact(block.text))
          append(' ')
        })
      }
    })
    .onDocument({
      text(chunk) {
        if (!skip && !blocked) append(chunk.text)
      }
    })
  function append(text) {
    if (page.length < 260000) page += text
    for (const block of open) if (block.text.length <= 16000) block.text += text
  }
  await rewriter
    .transform(new Response(html, { headers: { 'Content-Type': 'text/html;charset=utf-8' } }))
    .arrayBuffer()
  if (blocked || !candidates.length || !has(page, person.org)) return
  // Only a short labelled subject area can become a public search field.
  // Never retain HTML, client notes, links to social profiles or the full page.
  let area = ''
  for (const text of candidates) {
    const topic = text.match(
      /\b(?:research interests|research areas|areas of expertise|research topics|specialties)\s*[:–—-]?\s+([\p{L}\p{M} ,&'’()-]{4,120})(?=[.;\n]|$)/iu
    )?.[1]
    if (topic && !/\b(?:email|phone|personal|address|contact|www|mailto|private)\b/i.test(topic)) {
      area = compact(topic)
      break
    }
  }
  return { ...person, area }
}
