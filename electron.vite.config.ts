import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const channel = process.env.OUTREACH_BUILD_CHANNEL
if (channel && !['production', 'development'].includes(channel)) {
  throw new Error('OUTREACH_BUILD_CHANNEL must be production or development.')
}

// Only the channel is compiled in. Account tokens can only go to the two
// fixed origins in browser-handoff, never to a host passed at runtime.
export default defineConfig({
  main: {
    define: {
      __OUTREACH_DEVELOPMENT__: JSON.stringify(
        channel === 'development' || process.env.GITHUB_REF === 'refs/heads/development'
      )
    }
  },
  preload: {},
  renderer: {
    build: { minify: true },
    resolve: { alias: { '@renderer': resolve('src/renderer/src') } },
    plugins: [react(), tailwindcss()]
  }
})
