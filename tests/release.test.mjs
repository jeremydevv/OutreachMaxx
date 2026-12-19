import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, symlinkSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

test(
  'tagged release requires all platforms and signs the advertised version',
  { skip: process.platform === 'win32' },
  (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-sign-'))
    t.after(() => rmSync(cwd, { recursive: true, force: true }))
    const version = '9.9.9-beta.2'
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ version }))
    symlinkSync(resolve('node_modules'), join(cwd, 'node_modules'), 'dir')
    const path = join(cwd, 'installers')
    mkdirSync(path)
    const key = join(cwd, 'fixture.key')
    execFileSync('node_modules/.bin/tauri', ['signer', 'generate', '--ci', '-p', '', '-w', key], {
      cwd,
      stdio: 'ignore'
    })
    const run = () =>
      execFileSync(process.execPath, [resolve('scripts/release.mjs')], {
        cwd,
        stdio: 'ignore',
        env: {
          PATH: process.env.PATH,
          HOME: cwd,
          GITHUB_REPOSITORY: 'jeremydevv/OutreachMaxx',
          GITHUB_REF: 'refs/tags/v' + version,
          TAURI_SIGNING_PRIVATE_KEY: readFileSync(key, 'utf8').trim(),
          TAURI_SIGNING_PRIVATE_KEY_PASSWORD: ''
        }
      })
    assert.throws(run)
    for (const suffix of [
      'mac-arm64.dmg',
      'mac-x64.dmg',
      'mac-arm64.app.tar.gz',
      'mac-x64.app.tar.gz',
      'linux-x64.AppImage',
      'win-x64.exe'
    ]) {
      writeFileSync(join(path, 'OutreachMaxx-' + version + '-' + suffix), Buffer.alloc(1048577))
    }
    run()
    const manifest = JSON.parse(readFileSync(join(path, 'latest.json')))
    assert.equal(manifest.version, version)
    assert.equal(Object.keys(manifest.platforms).length, 4)
    for (const item of Object.values(manifest.platforms)) {
      assert.ok(
        item.url.startsWith(
          'https://github.com/jeremydevv/OutreachMaxx/releases/download/v' + version + '/'
        )
      )
      assert.ok(
        Buffer.from(item.signature, 'base64')
          .toString()
          .includes('version:' + version)
      )
    }
  }
)
