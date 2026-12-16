import { request } from 'node:https'
import { lookup } from 'node:dns'
import { isIP } from 'node:net'

export function isPublicAddress(ip: string): boolean {
  if (isIP(ip) !== 4) return false // IPv4-only lookup avoids IPv6/mapped-address ambiguity.
  const [a, b] = ip.split('.').map(Number)
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 198 && (b === 18 || b === 19))
  )
}
export function contactOnPage(html: string, email: string): boolean {
  const visible = html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/&#(?:64|x40);/gi, '@')
    .replace(/&#(?:46|x2e);/gi, '.')
    .replace(/&commat;/gi, '@')
  const addresses =
    visible.match(/[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? []
  return addresses.some((address) => address.toLowerCase() === email.toLowerCase())
}
export function supportedResearchClaims(
  html: string,
  excerpt?: string,
  eligibility?: string
): { sourceExcerpt?: string; eligibility: string } {
  const normalize = (value: string): string => value.replace(/\s+/g, ' ').trim().toLowerCase()
  const visible = normalize(
    html
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/g, "'")
  )
  return {
    sourceExcerpt:
      excerpt && excerpt.length >= 20 && visible.includes(normalize(excerpt)) ? excerpt : undefined,
    eligibility:
      eligibility &&
      /high[- ]school|secondary[- ]school/i.test(eligibility) &&
      visible.includes(normalize(eligibility))
        ? eligibility
        : 'Not confirmed — ask about high-school participation.'
  }
}
export function universityRedirect(from: string, location: string, hops: number): string {
  const target = new URL(location, from)
  if (
    hops >= 3 ||
    target.protocol !== 'https:' ||
    target.username ||
    target.password ||
    target.port ||
    !/\.(edu|ac\.[a-z]{2}|edu\.[a-z]{2})$/i.test(target.hostname)
  )
    throw new Error('Use a public HTTPS university faculty page.')
  return target.href
}
export function readUniversityPage(url: string, redirects = 0): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: 'GET',
        headers: { 'User-Agent': 'OutreachMaxx/0.1 contact-verification', Accept: 'text/html' },
        lookup: (host, options, callback) => {
          lookup(host, { family: 4, all: true }, (error, addresses) => {
            if (error || !addresses.length || addresses.some((a) => !isPublicAddress(a.address)))
              return callback(new Error('University page is not publicly reachable.'), '', 4)
            if (typeof options === 'object' && options.all) callback(null, addresses)
            else callback(null, addresses[0].address, 4)
          })
        }
      },
      (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode || 0) && res.headers.location) {
          res.resume()
          try {
            resolve(
              readUniversityPage(
                universityRedirect(url, res.headers.location, redirects),
                redirects + 1
              )
            )
          } catch (error) {
            reject(error)
          }
          return
        }

        if (res.statusCode !== 200 || !res.headers['content-type']?.includes('text/html')) {
          res.resume()
          reject(new Error('Open the university page and use its final HTML address.'))
          return
        }
        let body = ''
        let bytes = 0
        res.on('data', (chunk: Buffer) => {
          bytes += chunk.length
          if (bytes > 2_000_000) {
            req.destroy(new Error('University page is too large.'))
            return
          }
          body += chunk.toString('utf8')
        })
        res.on('end', () => resolve(body))
        res.on('error', reject)
      }
    )
    req.setTimeout(12000, () => req.destroy(new Error('University page timed out. Try again.')))
    const deadline = setTimeout(
      () => req.destroy(new Error('University page timed out. Try again.')),
      15000
    )
    req.on('close', () => clearTimeout(deadline))
    req.on('error', reject)
    req.end()
  })
}
