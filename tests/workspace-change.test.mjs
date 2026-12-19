import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const { outputFiles } = await build({
  entryPoints: ['src/preload/workspace-change.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false
})
const { workspaceTransfer, restoreTransfer } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
)

const padding = 'record '.repeat(20000)
const snapshot = (json, revision = 4) => ({ revision, json, files: ['a'.repeat(64)] })
test('small changes round-trip exactly at either edge and inside a large workspace', () => {
  for (const [from, to] of [
    ['same', 'same'],
    ['added', ''],
    ['', 'removed'],
    ['some text', 'replacement'],
    ['📚', '🍏'],
    ['🔖', '🔗'],
    ['abc', '\n\t😀\u0000'],
    ['“甲”', '“乙”'],
    ['𐀀', '𐐀']
  ]) {
    for (const index of [0, 72517, padding.length]) {
      const make = (value) => snapshot(padding.slice(0, index) + value + padding.slice(index))
      const source = make(from)
      const target = make(to)
      const wire = JSON.stringify(workspaceTransfer(source, target))
      assert(wire.length < 300)
      assert.deepEqual(restoreTransfer(source, JSON.parse(wire)), target)
    }
  }
})
test('fresh records, unrelated revisions and broad replacements use a full save', () => {
  const value = snapshot(padding)
  for (const base of [
    undefined,
    snapshot('other'),
    snapshot(padding, 3),
    snapshot('z'.repeat(padding.length))
  ])
    assert.equal(workspaceTransfer(base, value), value)
  const small = snapshot('tiny')
  assert.equal(workspaceTransfer(small, small), small)
})
test('reject malformed, stale and incomplete changes before the transactional save', () => {
  const source = snapshot(padding)
  const next = workspaceTransfer(source, snapshot(padding + ' extra'))
  for (const base of [undefined, snapshot(padding, 5), snapshot('wrong length')])
    assert.throws(() => restoreTransfer(base, next))
  for (const fields of [
    { start: -1 },
    { start: padding.length + 1 },
    { remove: -1 },
    { remove: 0.5 },
    { remove: padding.length + 1 },
    { size: padding.length + 1 },
    { insert: [] },
    { start: null }
  ]) {
    assert.throws(() => restoreTransfer(source, { ...next, change: { ...next.change, ...fields } }))
  }
})
