import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { createCipheriv, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Exercise the actual native storage adapter without touching a real OS keychain.
async function fixture(t, platform = 'darwin') {
  const dir = mkdtempSync(join(tmpdir(), 'omx-protected-'))
  const store = new Map()
  const id = Symbol('fixture')
  const marker = join(dir, 'profile-key.native.json')
  const legacy = join(dir, 'profile-key.enc')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let locked = false
  class Entry {
    constructor(service, name, options) {
      assert.equal(service, 'org.outreachmaxx.desktop.profile')
      assert.equal(options.linux.store, 'secret-service')
      this.name = name
    }
    getPassword() {
      if (locked) throw Error('locked')
      return store.get(this.name) ?? null
    }
    setPassword(value) {
      if (locked) throw Error('locked')
      assert(!store.has(this.name))
      store.set(this.name, value)
    }
  }
  const { outputFiles } = await build({
    stdin: {
      contents:
        'export * from "./src/desktop/native-storage";export * from "./src/desktop/profile-key"',
      resolveDir: process.cwd()
    },
    platform: 'node',
    format: 'cjs',
    bundle: true,
    write: false,
    define: { 'process.platform': JSON.stringify(platform) },
    plugins: [
      {
        name: 'fake-vault',
        setup(b) {
          b.onResolve({ filter: /^(@napi-rs\/keyring|\.\/platform)$/ }, ({ path }) => ({
            namespace: 'test',
            path
          }))
          b.onLoad({ filter: /.*/, namespace: 'test' }, ({ path }) => ({
            contents:
              path === './platform'
                ? 'export const app={getPath:()=>' + JSON.stringify(dir) + '}'
                : 'export const Entry=TestEntry'
          }))
        }
      }
    ]
  })
  const load = new Function('module', 'require', 'TestEntry', outputFiles[0].text)
  function start() {
    const mod = { exports: { [id]: true } }
    load(mod, (name) => process.getBuiltinModule(name), Entry)
    return mod.exports
  }
  return {
    dir,
    marker,
    legacy,
    start,
    store,
    lock: () => {
      locked = true
    }
  }
}

test('fresh desktop keys stay in persistent OS storage, records survive a restart', async (t) => {
  for (const platform of ['linux', 'darwin', 'win32']) {
    const f = await fixture(t, platform)
    const storage = f.start().safeStorage
    const encrypted = storage.encryptString('synthetic record')
    assert(!encrypted.equals(storage.encryptString('synthetic record')))
    assert.equal(encrypted.subarray(0, 4).toString(), 'OMX3')
    assert.equal(f.store.size, 1)
    assert(!readFileSync(f.marker, 'utf8').includes([...f.store.values()][0]))
    assert.equal(f.start().safeStorage.decryptString(encrypted), 'synthetic record')
    encrypted[17] ^= 1
    assert.throws(() => storage.decryptString(encrypted))
    f.lock()
    assert(!f.start().safeStorage.isEncryptionAvailable())
  }
})
test('resumes existing encrypted data by rewrapping its key only in the importer', async (t) => {
  const f = await fixture(t)
  const key = randomBytes(32)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const header = Buffer.from('OMX3')
  cipher.setAAD(header)
  const encrypted = Buffer.concat([cipher.update('unchanged'), cipher.final()])
  const record = Buffer.concat([header, iv, cipher.getAuthTag(), encrypted])
  const path = join(f.dir, 'credentials.v2.enc')
  writeFileSync(path, record)
  writeFileSync(f.legacy, 'wrapped')
  assert(!f.start().safeStorage.isEncryptionAvailable())
  assert.throws(() => f.start().openProfileKey(f.dir, () => 'invalid'))
  assert(!existsSync(f.marker))
  f.start().openProfileKey(f.dir, (wrapped) => {
    assert.equal(wrapped.toString(), 'wrapped')
    return key.toString('base64')
  })
  assert.equal(f.start().safeStorage.decryptString(readFileSync(path)), 'unchanged')
  f.start().openProfileKey(f.dir, () => assert.fail('duplicate import'))
  assert.deepEqual(readFileSync(path), record)
  assert.equal(readFileSync(f.legacy, 'utf8'), 'wrapped')
  assert.equal(f.store.size, 1)
})
test('missing, wrong or corrupt keys never overwrite existing records', async (t) => {
  const f = await fixture(t)
  f.start().safeStorage.encryptString('new key')
  const id = [...f.store.keys()][0]
  f.store.set(id, randomBytes(32).toString('base64'))
  assert(!f.start().safeStorage.isEncryptionAvailable())
  f.store.clear()
  assert(!f.start().safeStorage.isEncryptionAvailable())
  writeFileSync(f.marker, '{}')
  assert(!f.start().safeStorage.isEncryptionAvailable())
  unlinkSync(f.marker)
  for (const name of ['credentials.v2.enc', 'outreach.sqlite', 'oauth-clients.json']) {
    const path = join(f.dir, name)
    writeFileSync(path, 'original')
    assert.throws(() => f.start().safeStorage.encryptString('new'))
    assert(!existsSync(f.marker))
    assert.equal(readFileSync(path, 'utf8'), 'original')
    unlinkSync(path)
  }
  assert.equal(f.store.size, 0)
})
