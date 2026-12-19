/* eslint-disable @typescript-eslint/explicit-function-return-type -- Node build scripts. */
import { build as bundle } from 'esbuild'
import { build as vite } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { resolve, join } from 'node:path'
import { readFileSync } from 'node:fs'

const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const platform = resolve('src/desktop/platform.ts')

export async function bundleService({ destination, development, plugins = [], entry, clients }) {
  const result = await bundle({
    entryPoints: [entry || 'src/desktop/service.ts'],
    outfile: join(destination, 'service/main/index.cjs'),
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    bundle: true,
    metafile: true,
    minify: true,
    legalComments: 'external',
    define: {
      __DESKTOP_CLIENTS__: JSON.stringify(clients || {}),
      __APP_VERSION__: JSON.stringify(pkg.version),
      __OUTREACH_DEVELOPMENT__: JSON.stringify(development)
    },
    // Keep PDF.js and its optional native canvas at their known paths.
    external: ['pdf-parse', '@napi-rs/keyring'],
    plugins: [
      ...plugins,
      {
        name: 'desktop-platform',
        setup(build) {
          build.onResolve({ filter: /^\.\.?\/secure-storage$/ }, ({ resolveDir, path }) =>
            resolve(resolveDir, path) === resolve('src/main/secure-storage')
              ? { path: resolve('src/desktop/native-storage.ts') }
              : null
          )
          build.onResolve({ filter: /^\.\.?\/platform$/ }, ({ resolveDir, path }) =>
            resolve(resolveDir, path) === resolve('src/main/platform') ? { path: platform } : null
          )
          build.onResolve(
            { filter: /^(electron|electron-updater|@electron-toolkit)(\/|$)/ },
            () => {
              throw Error('Electron cannot be loaded in the desktop service.')
            }
          )
        }
      }
    ]
  })
  if (!Object.hasOwn(result.metafile.inputs, 'src/desktop/platform.ts'))
    throw Error('No native desktop platform in service bundle.')
  return result.metafile
}

// Chromium adds a synthetic bold pass to intermediate SF weights between
// Medium and Semibold on macOS. WebKit paints the same advances but drops
// 20–29% of the ink. Restore the measured stroke without changing widths,
// line breaks or the shared stylesheet. A new font weight resets inheritance.
const macSystemFont = {
  postcssPlugin: 'outreach-mac-system-font',
  Once(root) {
    root.walkDecls(/^font(-weight)?$/, (decl) => {
      if (decl.parent.type !== 'rule') return
      const file = decl.source?.input.file ?? ''
      if (!file.includes('/src/renderer/src/spaces/')) return
      const weight = Number(decl.value.split(/\s/)[0])
      if (!weight) return
      const stroke = weight > 500 && weight < 600 ? (weight < 540 ? '0.037em' : '0.027em') : '0'
      decl.cloneAfter({ prop: '-webkit-text-stroke-width', value: stroke })
    })
  }
}

export async function bundleRenderer({ destination, mode = 'production', plugins = [] }) {
  await vite({
    configFile: false,
    envFile: false,
    css: { postcss: { plugins: process.platform === 'darwin' ? [macSystemFont] : [] } },
    root: resolve('src/renderer'),
    base: './',
    mode,
    resolve: { alias: { '@renderer': resolve('src/renderer/src') } },
    cacheDir: resolve('.runtime/desktop/vite-cache'),
    plugins: [
      {
        name: 'native-entry',
        transformIndexHtml: {
          order: 'pre',
          handler(html) {
            // Tauri injects its restrictive CSP for the packaged webview.
            return html
              .replace(/<meta\s+http-equiv="Content-Security-Policy"[^>]+>/, '')
              .replace('src="/src/main.tsx"', 'src="/src/desktop.ts"')
          }
        }
      },
      ...plugins,
      react(),
      tailwindcss()
    ],
    build: {
      target: ['es2022', 'safari16.4'],
      outDir: destination,
      emptyOutDir: true,
      minify: true,
      sourcemap: false,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('/@phosphor-icons/react/')) return 'space-symbols'
          }
        }
      }
    },
    logLevel: 'warn'
  })
}
