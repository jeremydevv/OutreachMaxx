// Check the compiled native service, including the release constant which
// must not depend on a runner's environment or the workspace's display name.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import { bundleService } from '../scripts/desktop/bundle.mjs'
import { providers } from './desktop/providers.mjs'

for (const development of [false, true]) {
  test(
    'Native directory availability for ' + (development ? 'development' : 'production'),
    { timeout: 30000 },
    async (t) => {
      const dir = await mkdtemp(join(tmpdir(), 'omx-channel-'))
      const profile = join(dir, 'OutreachMaxx Development')
      await mkdir(profile)
      const fixture = join(dir, 'fixture.json')
      await writeFile(fixture, '{}')
      let child
      t.after(async () => {
        if (child?.exitCode === null) {
          const close = once(child, 'close')
          child.kill()
          await close
        }
        await rm(dir, { recursive: true, force: true })
      })
      await bundleService({
        destination: dir,
        development,
        plugins: providers,
        entry: 'tests/desktop/worker.mjs'
      })
      child = spawn(
        process.execPath,
        ['--no-warnings', join(dir, 'service/main/index.cjs'), profile, ''],
        {
          cwd: dir,
          env: {
            OUTREACH_TEST_STATE: fixture,
            HOME: dir,
            TEMP: dir,
            TMP: dir,
            TMPDIR: dir,
            SystemRoot: process.env.SystemRoot,
            OUTREACH_BUILD_CHANNEL: development ? 'production' : 'development'
          },
          stdio: ['pipe', 'pipe', 'ignore']
        }
      )
      const done = once(child, 'close')
      const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
      const next = async (id) => {
        for (;;) {
          const frame = await lines.next()
          assert(!frame.done, 'service exited early')
          const result = JSON.parse(frame.value)
          if (id ? result.id === id : result.control === 'ready') return result
        }
      }
      await next()
      const request = async (id, method, args = []) => {
        child.stdin.write(JSON.stringify({ id, method, args }) + '\n')
        return next(id)
      }
      const load = await request(1, 'spaces:load')
      assert.equal(load.error, undefined)
      assert.equal(load.result.sharedDirectory, development ? 'publish' : undefined)
      if (!development) {
        for (const [index, action] of ['mine', 'publish', 'search', 'withdraw'].entries()) {
          const reply = await request(index + 2, 'spaces:directory', [{ action }])
          assert.match(reply.error, /directory is unavailable/i)
        }
      }
      child.stdin.end('{"command":"shutdown"}\n')
      assert.equal((await done)[0], 0)
    }
  )
}
