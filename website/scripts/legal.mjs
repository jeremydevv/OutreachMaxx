// Pre-render the public routes and both branded account shells using the same
// components as the browser. Policy content must remain readable without JS.
import React from 'react'
import { renderToString } from 'react-dom/server'
import { build } from 'esbuild'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { isAuth, origins, pageFile, pages } from '../shared/site.js'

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
  for (const [path, [name, description]] of Object.entries(pages)) {
    const indexable = !dev && publicPaths.includes(path)
    const title = (dev ? 'Development · ' : '') + name + (path === '/' ? '' : ' — OutreachMaxx')
    const html = renderToString(React.createElement(App, { path, environment, accountSite: origins[environment], operator }))
    const meta = [
      indexable
        ? '<link rel="canonical" href="' + origins.production + path + '"/>'
        : '<meta name="robots" content="noindex,nofollow"/>',
      '<meta property="og:title" content="' + title + '"/>',
      '<meta property="og:description" content="' + description + '"/>',
      '<meta property="og:site_name" content="OutreachMaxx"/>',
      '<meta property="og:image" content="' + origins[environment] + '/icon.png"/>'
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
