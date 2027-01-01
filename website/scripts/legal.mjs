// Pre-render the public routes and both branded account shells using the same
// components as the browser. Policy content must remain readable without JS.
import React from 'react'
import { renderToString } from 'react-dom/server'
import { build } from 'esbuild'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { isAuth, origins, pageFile, pages, platforms } from '../shared/site.js'

// Keep page metadata out of the shared browser and Worker routing table.
const publicMetadata = {
  '/': [
    'OutreachMaxx — Desktop email outreach for students',
    'Find professors, internships and job openings. Review each email before sending it from Gmail or Outlook, then track replies by project on your desktop.'
  ],
  '/download': [
    'Downloads for Windows, macOS and Linux',
    'Check which OutreachMaxx installers are available for Windows, macOS and Linux. Find file details, SHA-256 checksums and release history.'
  ],
  '/connections': [
    'Set up Gmail, Outlook and drafting tools',
    'Learn how to use OutreachMaxx locally, connect Gmail or Outlook and write emails on your own or with help from ChatGPT.'
  ],
  '/project': [
    'Project source code, releases and support',
    'Explore the OutreachMaxx source code on GitHub, find desktop releases and learn how to report a bug, suggest a change or contribute code.'
  ],
  '/privacy': [
    pages['/privacy'][0],
    'Learn how OutreachMaxx handles profile information, email permissions and data shared with connected services, and how to revoke access or delete data.'
  ],
  '/terms': [
    pages['/terms'][0],
    'Read the terms for using the OutreachMaxx desktop app and website, including eligibility, acceptable use, downloads and third-party services.'
  ]
}

function homeStructuredData(environment, description) {
  const url = origins[environment] + '/'
  const site = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'OutreachMaxx',
    url,
    mainEntity: {
      '@type': 'SoftwareApplication',
      name: 'OutreachMaxx',
      url,
      description,
      operatingSystem: [...new Set(Object.values(platforms).map(({ system }) => system))]
    }
  }
  return '<script type="application/ld+json">' + JSON.stringify(site).replaceAll('<', '\\u003c') + '</script>'
}

await mkdir('.wrangler', { recursive: true })
await build({
  entryPoints: ['src/App.jsx'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  packages: 'external',
  outfile: '.wrangler/pages.mjs'
})
const { App } = await import('../.wrangler/pages.mjs')
const operator = process.env.SITE_OPERATOR?.trim() || 'OutreachMaxx'
if (operator.length > 100 || /[<>&"\x00-\x1f]/.test(operator)) throw Error('Invalid site operator')
const template = await readFile('dist/index.html', 'utf8')
const publicPaths = Object.keys(pages).filter((p) => !isAuth(p) && p !== '/404')
for (const environment of Object.keys(origins)) {
  const dev = environment === 'development'
  for (const [path, defaults] of Object.entries(pages)) {
    const indexable = !dev && publicPaths.includes(path)
    const [name, description] = publicMetadata[path] ?? defaults
    const title = (dev ? 'Development · ' : '') + name + (path === '/' ? '' : ' — OutreachMaxx')
    const html = renderToString(React.createElement(App, { path, environment, accountSite: origins[environment], operator }))
    const meta = [
      indexable
        ? '<link rel="canonical" href="' + origins.production + path + '"/>'
        : '<meta name="robots" content="noindex,nofollow"/>',
      '<meta property="og:title" content="' + title + '"/>',
      '<meta property="og:description" content="' + description + '"/>',
      '<meta property="og:site_name" content="OutreachMaxx"/>',
      '<meta property="og:image" content="' + origins[environment] + '/icon.png"/>',
      ...(path === '/' ? [homeStructuredData(environment, description)] : [])
    ].join('\n    ')
    const attribution = ['/privacy', '/terms'].includes(path) ? ' data-operator="' + operator + '"' : ''
    const output = template
      .replace('<html lang="en">', () => '<html lang="en" data-environment="' + environment + '" data-account-site="' + origins[environment] + '"' + attribution + '>')
      .replace('<title>OutreachMaxx</title>', '<title>' + title + '</title>\n    ' + meta)
      .replace('A desktop workspace for student outreach.', description)
      .replace('<div id="root"></div>', () => '<div id="root">' + html + '</div>')
    const file = 'dist' + pageFile(path, environment)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, output)
  }
}
await writeFile(
  'dist/sitemap.xml',
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    publicPaths
      .map((path) => '  <url><loc>' + origins.production + path + '</loc></url>')
      .join('\n') +
    '\n</urlset>\n'
)
