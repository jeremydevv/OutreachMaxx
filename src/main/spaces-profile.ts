import { lookup } from 'node:dns'
import { request } from 'node:https'
import { DomUtils as dom, parseDocument } from 'htmlparser2'
import type { SpaceIdentity, SourceDetails } from '../preload/spaces'
import type { ReachRow } from '../preload/reach'
import { isPublicAddress } from './research'
import { emailAddress, text } from './outreach-domain'

const compact = (s: string): string => s.replace(/\s+/g, ' ').trim()
const normalized = (s: string): string => compact(s.normalize('NFKC')).toLowerCase()
const linked = /^https:\/\/(?:www\.)?linkedin\.com\/in\/[\w%.-]+\/?$/i
const individual =
  /\b(?:profile|faculty|staff|person|member|bio|researcher|employee|directory|contact|team)\b/i
const names = (v: string): string => normalized(v.replace(/^(?:dr|prof|professor)\.?\s+/i, ''))
const addresses = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi
export function profileURL(person: SpaceIdentity): URL {
  const target = new URL(text(person.website, 'public profile URL', 1800))
  const host = target.hostname
  const domain = emailAddress(person.email).split('@')[1]
  const academic = /\.(?:edu|ac\.[a-z]{2}|edu\.[a-z]{2})$/.test(host)
  const workplace =
    (host === domain || host.endsWith('.' + domain)) &&
    !/^(?:gmail|outlook|yahoo|hotmail|proton|icloud)\./i.test(domain)
  if (
    target.protocol !== 'https:' ||
    target.username ||
    target.password ||
    target.port ||
    !host.includes('.') ||
    (!academic && !workplace) ||
    /[@\r\n]/.test(target.href) ||
    /\/(?:logout|signout|unsubscribe|remove|delete)(?:[/?]|$)/i.test(target.pathname)
  )
    throw Error('Use an HTTPS university profile or a public page from the contact’s work domain.')
  target.hash = ''
  return target
}
// Only public HTTPS pages, no cookies, authentication, redirects or arbitrary image hosts.
function publicBytes(target: URL, image = false): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const req = request(
      target,
      {
        method: 'GET',
        signal: AbortSignal.timeout(12000),
        headers: {
          Accept: image ? 'image/png, image/jpeg, image/webp' : 'text/html',
          'User-Agent': 'OutreachMaxx/1.0 public contact details'
        },
        lookup(host, options, cb) {
          lookup(host, { family: 4, all: true }, (err, rows) => {
            if (
              err ||
              !rows.length ||
              rows.some(
                (r) =>
                  !isPublicAddress(r.address) ||
                  /^(?:192\.0\.|192\.88\.99\.|198\.51\.100\.|203\.0\.113\.)/.test(r.address)
              )
            )
              return cb(Error('Public domains only.'), '', 4)
            if (typeof options === 'object' && options.all) cb(null, rows)
            else cb(null, rows[0].address, 4)
          })
        }
      },
      (response) => {
        const mime = response.headers['content-type'] || ''
        if (
          response.statusCode !== 200 ||
          !(image ? /^image\/(?:jpeg|png|webp)\b/i : /^text\/html\b/i).test(mime)
        ) {
          response.destroy()
          reject(Error('Use the direct public profile address.'))
          return
        }
        const chunks: Buffer[] = []
        let size = 0
        response.on('data', (buf: Buffer) => {
          size += buf.length
          if (size > 2_000_000) req.destroy(Error('The public page is too large.'))
          else chunks.push(buf)
        })
        response.on('end', () => resolve(Buffer.concat(chunks)))
        response.on('error', reject)
      }
    )
    req.on('error', reject)
    req.end()
  })
}
type Findings = {
  excerpt: string
  photoUrl?: string
  linkedIn?: string
  history?: string
  roleConfirmed: boolean
}
function contains(value: string, phrase: string): boolean {
  const words = (s: string): string =>
    ' ' +
    normalized(s)
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
      .trim() +
    ' '
  return !!phrase.trim() && words(value).includes(words(phrase))
}
export function publishedDetails(person: SpaceIdentity, html: string): Findings {
  const source = profileURL(person)
  if (html.length > 2_000_000) throw Error('The public page is too large.')
  const doc = parseDocument(html)
  const structured = dom
    .findAll((e) => e.name === 'script' && e.attribs.type === 'application/ld+json', doc.children)
    .slice(0, 20)
    .map((e) => dom.textContent(e))
    .filter((s) => s.length < 60000)
  for (const element of dom.findAll(
    (e) =>
      ['script', 'style', 'template', 'noscript', 'svg'].includes(e.name) ||
      e.attribs.hidden !== undefined ||
      e.attribs['aria-hidden'] === 'true' ||
      /display\s*:\s*none|visibility\s*:\s*hidden/i.test(e.attribs.style || ''),
    doc.children
  ))
    dom.removeElement(element)
  // Keep adjacent HTML blocks from joining names, roles and email addresses.
  const space = parseDocument(' ').children[0]
  for (const node of dom.findAll(
    (e) => /^(p|li|h[1-6]|dt|dd|td|th|div|br|a|section|article|span)$/.test(e.name),
    doc.children
  )) {
    dom.prependChild(node, space.cloneNode())
    dom.appendChild(node, space.cloneNode())
  }
  const name = names(person.name)
  const email = emailAddress(person.email)
  if (!name.includes(' ') || name.length < 4) throw Error('Enter a full name.')
  const paths = dom.findAll(
    (e) => ['article', 'li', 'tr', 'section', 'div', 'main', 'body', 'address'].includes(e.name),
    doc.children
  )
  const blocks = paths.filter(
    (e) => e.name !== 'div' || individual.test((e.attribs.class || '') + ' ' + (e.attribs.id || ''))
  )
  if (blocks.length > 3000) throw Error('Choose a direct profile page.')
  const found = blocks
    .map((el) => {
      // Some university templates split one article into a heading and
      // contact body. Only pair those two sections within their own article.
      for (
        let part: typeof el | null = el;
        part;
        part = part.parent?.type === 'tag' ? part.parent : null
      ) {
        if (
          part.name === 'div' &&
          part.parent?.type === 'tag' &&
          part.parent.name === 'article' &&
          /^profile-(header|body)$/i.test((part.attribs.class || '').trim())
        )
          return
      }
      const sections =
        el.name === 'article'
          ? dom.findAll(
              (n) =>
                n.parent === el &&
                n.name === 'div' &&
                /^profile-(header|body)$/i.test((n.attribs.class || '').trim()),
              el.children
            )
          : []
      if (sections.length) {
        const [header, body] = sections
        if (
          sections.length !== 2 ||
          normalized(header.attribs.class) !== 'profile-header' ||
          normalized(body.attribs.class) !== 'profile-body' ||
          !contains(dom.innerText(header), name) ||
          !contains(dom.innerText(header), person.role)
        )
          return
        const links = dom.findAll(
          (n) => n.name === 'a' && /^mailto:/i.test(n.attribs.href || ''),
          body.children
        )
        const emails =
          dom.innerText(body) +
          ' ' +
          links.map((n) => n.attribs.href.split('?')[0].slice(7)).join(' ')
        if (!emails.toLowerCase().match(addresses)?.includes(email)) return
      }
      // A directory with multiple faculty cards must be matched within one card.
      if (
        dom.findOne(
          (n) =>
            n.name === 'article' ||
            n.name === 'tr' ||
            (['div', 'li', 'section'].includes(n.name) &&
              !sections.includes(n) &&
              /\b(?:person|faculty|researcher|member|staff|profile|card)\b/i.test(
                n.attribs.class || ''
              )),
          el.children
        )
      )
        return
      const links = dom.findAll((n) => n.name === 'a' && !!n.attribs.href, [el])
      const mail = links
        .filter((n) => /^mailto:/i.test(n.attribs.href))
        .map((n) => n.attribs.href.split('?')[0].slice(7))
      const plain = compact(dom.innerText(el))
      const ids = new Set((plain + ' ' + mail.join(' ')).toLowerCase().match(addresses) || [])
      if (!ids.has(email) || ids.size !== 1 || !contains(plain, name) || plain.length > 18000)
        return
      return { el, links, plain }
    })
    .filter((v) => !!v)
    .sort((a, b) => a.plain.length - b.plain.length)
  if (!found.length) throw Error('Could not match a single published address to this name.')
  const details: Findings = {
    excerpt: found[0].plain.replace(addresses, '').slice(0, 340),
    roleConfirmed: false
  }
  const history = new Set<string>()
  const profileLinks = new Set<string>()
  const takeImage = (src: string): void => {
    try {
      const img = new URL(src, source)
      if (
        img.origin === source.origin &&
        !img.username &&
        !img.password &&
        img.href.length < 1600 &&
        !details.photoUrl &&
        !/logo|placeholder|default|blank|avatar|silhouette|tracking|unsubscribe|logout|delete|remove/i.test(
          img.pathname
        )
      )
        details.photoUrl = img.href
    } catch {
      /* Ignore malformed image links. */
    }
  }
  // Structured data may supply the picture and a previous role only after a
  // visible name/address match. Never follow links to automate a social login.
  for (const block of structured) {
    let values: unknown
    try {
      values = JSON.parse(block)
    } catch {
      continue
    }
    const array = (value: unknown): unknown[] => (Array.isArray(value) ? value : [value])
    const object = (v: unknown): Record<string, unknown> =>
      v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
    const string = (v: unknown): string => (typeof v === 'string' ? compact(v) : '')
    for (const item of array(object(values)['@graph'] || values).slice(0, 80)) {
      const value = object(item)
      if (!array(value['@type']).includes('Person') || names(string(value.name)) !== name) continue
      if (value.email && normalized(string(value.email)).replace(/^mailto:/, '') !== email) continue
      const img = string(value.image) || string(object(value.image).url)
      if (img) takeImage(img)
      for (const link of array(value.sameAs)) {
        const href = string(link).split(/[?#]/)[0]
        if (linked.test(href) && href.length <= 160) profileLinks.add(href)
      }
      for (const rel of array(value.worksFor).slice(0, 6)) {
        const role = object(rel)
        if (!['Role', 'EmployeeRole', 'OrganizationRole'].includes(string(role['@type']))) continue
        const title = string(role.roleName),
          org = string(object(role.worksFor).name)
        const start = string(role.startDate).slice(0, 4),
          end = string(role.endDate).slice(0, 4)
        if (
          !title ||
          !org ||
          !/^(?:19|20)\d{2}$/.test(start) ||
          !/^(?:19|20)\d{2}$/.test(end) ||
          start > end
        )
          continue
        if (title.length + org.length < 155 && !/[<>@]|https?:/i.test(title + org))
          history.add(start + '–' + end + ' · ' + title + ' at ' + org)
      }
    }
  }
  for (const { el, links, plain } of found) {
    if (!details.roleConfirmed && person.role.length >= 3 && contains(plain, person.role))
      details.roleConfirmed = true
    for (const link of links) {
      const href = link.attribs.href.split(/[?#]/)[0]
      if (linked.test(href) && href.length <= 160) profileLinks.add(href)
    }
    const images = dom.findAll(
      (n) => n.name === 'img' && !!(n.attribs.src || n.attribs['data-src']),
      [el]
    )
    for (const image of images) {
      const alt = normalized(image.attribs.alt || '')
      if (
        !contains(alt, name) &&
        !(
          images.length === 1 &&
          !alt &&
          individual.test(image.attribs.class || '') &&
          plain.length < 650
        )
      )
        continue
      takeImage(image.attribs['data-src'] || image.attribs.src)
    }
    const items = dom.findAll((n) => ['p', 'li', 'dd', 'tr'].includes(n.name), [el])
    for (const item of items) {
      const line = compact(dom.innerText(item))
      if (
        line.length > 190 ||
        line.length < 10 ||
        /https?:|@|publication|copyright|award/i.test(line) ||
        !/\b(professor|director|engineer|researcher|fellow|scientist|analyst|coordinator|manager|instructor|lecturer|designer|worked|served|consultant|assistant|intern)\b/i.test(
          line
        )
      )
        continue
      if (
        /(?:19|20)\d\d\s*(?:-|–|—|to)\s*(?:present|current|(?:19|20)\d\d)|\b(?:previously|formerly)\b/i.test(
          line
        )
      )
        history.add(line)
    }
    if (['body', 'main'].includes(el.name)) break
  }
  if (profileLinks.size === 1) details.linkedIn = [...profileLinks][0]
  if (history.size) details.history = [...history].slice(0, 4).join('\n')
  return details
}

export async function verifyPublished(person: SpaceIdentity): Promise<ReachRow> {
  const url = profileURL(person)
  const { excerpt, roleConfirmed } = publishedDetails(
    person,
    (await publicBytes(url)).toString('utf8')
  )
  if (!roleConfirmed)
    throw Error('Use the role exactly as it appears on this person’s public page.')
  const name = text(person.name, 'full name', 140),
    org = text(person.org, 'organization', 160),
    role = text(person.role, 'role', 100)
  return {
    name,
    org,
    role,
    email: emailAddress(person.email),
    website: url.href,
    source: 'Public profile',
    area: role,
    region: '',
    rationale: 'Name, role and address matched on the public profile.',
    score: 90,
    evidence: {
      roleConfirmed: true,
      emailConfirmed: true,
      eligibility: 'Confirm availability with the contact.',
      checkedAt: new Date().toISOString(),
      excerpt
    }
  }
}
export async function readDetails(person: SpaceIdentity): Promise<SourceDetails> {
  const url = profileURL(person)
  const found = publishedDetails(person, (await publicBytes(url)).toString('utf8'))
  const result: SourceDetails = {
    url: url.href,
    checkedAt: Date.now(),
    linkedIn: found.linkedIn,
    history: found.history
  }
  if (found.photoUrl) {
    try {
      const image = await publicBytes(new URL(found.photoUrl), true)
      const mime = image.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
        ? 'jpeg'
        : image.readUInt32BE(0) === 0x89504e47
          ? 'png'
          : image.toString('ascii', 8, 12) === 'WEBP'
            ? 'webp'
            : ''
      if (mime) result.photo = 'data:image/' + mime + ';base64,' + image.toString('base64')
    } catch {
      /* A missing headshot does not erase independently verified information. */
    }
  }
  return result
}
