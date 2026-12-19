import { execFileSync } from 'node:child_process'
import { build } from 'esbuild'
import { setTimeout as delay } from 'node:timers/promises'
import { fixture, launch } from './window.mjs'

export { fixture }
const dom = await build({
  entryPoints: ['tests/desktop/dom.mjs'],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  write: false
})
const actions = dom.outputFiles[0].text

export async function openJourney(dir, port) {
  const app = await launch(dir, port)
  try {
    await app.evaluate('(()=>{' + actions + ';return true})()')
    function selector(path = []) {
      const more = (kind, query, options) => selector([...path, { kind, query, options }])
      const result = {
        getByRole: (role, options) => more('role', role, options),
        getByText: (text, options) => more('text', text, options),
        getByLabel: (name, options) => more('label', name, options),
        locator: (css) => more('css', css),
        filter: ({ hasText }) => more('filter', hasText),
        first: () => more('first'),
        last: () => more('last')
      }
      for (const method of [
        'click',
        'fill',
        'check',
        'uncheck',
        'isChecked',
        'isDisabled',
        'count',
        'inputValue',
        'waitFor',
        'press',
        'getAttribute',
        'setInputFiles',
        'innerText'
      ]) {
        result[method] = async (value) => {
          const payload = JSON.stringify({ path, method, value }, (_key, v) =>
            v instanceof RegExp ? { rx: v.source, flags: v.flags } : v
          )
          return app.evaluate(
            'window.operate(JSON.parse(' +
              JSON.stringify(payload) +
              ',(_,v)=>v?.rx?new RegExp(v.rx,v.flags):v))'
          )
        }
      }
      return result
    }
    const page = {
      ...selector(),
      evaluate: app.evaluate,
      screenshot: async (options) => {
        await delay(110)
        if (process.platform === 'linux' && process.env.OMX_TEST_X11_CAPTURE === '1') {
          // Discard only the GTK menu above the webview. Capture the visible
          // X window owned by the isolated fixture, never the root display.
          const [w, h] = await app.evaluate(() => [innerWidth, innerHeight])
          const id = execFileSync(
            'xdotool',
            ['search', '--onlyvisible', '--pid', String(app.child.pid)],
            {
              encoding: 'utf8',
              timeout: 5000
            }
          )
            .trim()
            .split('\n')
            .at(-1)
          if (!/^[1-9][0-9]*$/.test(id)) throw Error('No test window')
          execFileSync(
            'import',
            [
              '-window',
              id,
              '-gravity',
              'South',
              '-crop',
              w + 'x' + h + '+0+0',
              '+repage',
              'png32:' + options.path
            ],
            { timeout: 15000 }
          )
          return
        }
        return app.screenshot(options)
      },
      isClosed: () => app.child.exitCode !== null,
      async setViewportSize({ width, height }) {
        const inset =
          process.platform === 'linux' ? await app.evaluate(() => outerHeight - innerHeight) : 0
        await app.send('size', { width, height: height + inset })
        for (let i = 0; i < 100; i++) {
          const ok = await app.evaluate(
            ([w, h]) => innerWidth === w && innerHeight === h,
            [width, height]
          )
          if (ok) return
          await delay(20)
        }
        throw Error(
          'Unexpected WebKit viewport ' + (await app.evaluate(() => [innerWidth, innerHeight]))
        )
      }
    }
    return { app, page }
  } catch (e) {
    await app.close()
    throw e
  }
}
