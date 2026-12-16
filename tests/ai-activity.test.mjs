import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'

test('AI activity covers overlapping work and clears after completion and failure', async () => {
  const result = await build({
    entryPoints: ['src/main/ai-activity.ts'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm'
  })
  const { aiActive, onAiActivity, trackAi } = await import(
    `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`
  )
  const events = []
  const unsubscribe = onAiActivity((active) => events.push(active))
  let finish
  const first = trackAi(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const second = trackAi(async () => {
    throw new Error('canceled')
  })
  await assert.rejects(second, /canceled/)
  assert.equal(aiActive(), true)
  finish()
  await first
  assert.equal(aiActive(), false)
  assert.deepEqual(events, [true, false])
  unsubscribe()
})
