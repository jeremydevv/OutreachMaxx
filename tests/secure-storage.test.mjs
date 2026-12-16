import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'

function profile(t) {
  const path = mkdtempSync(join(tmpdir(), 'omx-storage-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}

// Bundle each instance independently to exercise process restarts without
// touching the developer's actual credential store.
async function start(dir, platform = 'linux', backend = 'gnome_libsecret', available = true) {
  const { outputFiles } = await build({
    entryPoints: ['src/main/secure-storage.ts'],
    platform: 'node',
    format: 'esm',
    bundle: true,
    write: false,
    define: { 'process.platform': JSON.stringify(platform) },
    plugins: [
      {
        name: 'system-storage',
        setup(b) {
          b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'os' }))
          b.onLoad({ filter: /.*/, namespace: 'os' }, () => ({
            contents: `export const app={getPath:()=>${JSON.stringify(dir)}}
              export const safeStorage={
                isEncryptionAvailable:()=>${available},
                getSelectedStorageBackend:()=>${JSON.stringify(backend)},
                encryptString:s=>Buffer.from('wrapped:'+s),
                decryptString:b=>{const s=b.toString(); if (!s.startsWith('wrapped:')) throw Error('locked');return s.substring(8)}
              }`
          }))
        }
      }
    ]
  })
  const url =
    'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
  return (await import(url + '#' + Math.random())).safeStorage
}

test('Records survive a restart on supported credential stores', async (t) => {
  for (const [os, backend] of [
    ['darwin', 'keychain'],
    ['win32', 'dpapi'],
    ...['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].map((name) => ['linux', name])
  ]) {
    const dir = profile(t)
    const store = await start(dir, os, backend)
    const plain = 'confidential message 🎓'
    const first = store.encryptString(plain)
    assert.equal(first.includes(plain), false)
    assert.notDeepEqual(first, store.encryptString(plain))
    assert.equal((await start(dir, os, backend)).decryptString(first), plain)
    assert.deepEqual(readdirSync(dir), ['profile-key.enc'])
  }
})

test('A locked, unknown or plaintext backend never creates a key or writes data', async (t) => {
  for (const args of [
    ['linux', 'basic_text'],
    ['linux', 'unknown'],
    ['linux', 'other'],
    ['android'],
    ['win32', 'dpapi', false],
    ['darwin', 'keychain', false]
  ]) {
    const dir = profile(t)
    const store = await start(dir, ...args)
    assert.equal(store.isEncryptionAvailable(), false)
    assert.throws(() => store.encryptString('test'), /credential store/)
    assert.deepEqual(readdirSync(dir), [])
  }
})

test('Records reject a different profile, modification and truncation', async (t) => {
  const store = await start(profile(t))
  const record = store.encryptString('text')
  assert.equal(store.decryptString(store.encryptString('')), '')
  for (const index of [0, 5, 17, 33]) {
    const changed = Buffer.from(record)
    changed[index] ^= 1
    assert.throws(() => store.decryptString(changed))
  }
  assert.throws(() => store.decryptString(record.subarray(0, 31)))
  const other = await start(profile(t))
  assert.throws(() => other.decryptString(record))
})

test('A missing or damaged key is never replaced over an existing profile', async (t) => {
  const dir = profile(t)
  const path = join(dir, 'profile-key.enc')
  const record = (await start(dir)).encryptString('account')
  const wrapped = readFileSync(path)
  writeFileSync(join(dir, 'credentials.enc'), record)
  unlinkSync(path)
  const restarted = await start(dir)
  assert.equal(restarted.isEncryptionAvailable(), false)
  assert.throws(() => restarted.encryptString('new'), /missing/)
  for (const bad of ['corrupt', 'wrapped:d3Jvbmc=']) {
    writeFileSync(path, bad)
    assert.equal((await start(dir)).isEncryptionAvailable(), false)
    assert.equal(readFileSync(path, 'utf8'), bad)
  }
  writeFileSync(path, wrapped)
  assert.equal((await start(dir)).decryptString(record), 'account')
})
