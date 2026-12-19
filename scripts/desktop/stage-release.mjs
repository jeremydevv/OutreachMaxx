/* eslint-disable @typescript-eslint/explicit-function-return-type -- Standalone Node staging script. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import pkg from '../../package.json' with { type: 'json' }

const bundle = 'src-tauri/target/release/bundle'
mkdirSync('installers')
const prefix = 'installers/OutreachMaxx-' + pkg.version + '-'
const select = (folder, ending, output) => {
  const directory = join(bundle, folder)
  const files = readdirSync(directory).filter(
    (name) => name.endsWith(ending) && name.includes(pkg.version)
  )
  assert.equal(files.length, 1, 'Expected exactly one matching ' + ending)
  copyFileSync(join(directory, files[0]), prefix + output)
}
if (process.platform === 'darwin') {
  assert.ok(['x64', 'arm64'].includes(process.arch))
  const name = 'mac-' + process.arch
  select('dmg', '_' + process.arch + '.dmg', name + '.dmg')
  execFileSync(
    'tar',
    ['-czf', prefix + name + '.app.tar.gz', '-C', join(bundle, 'macos'), 'OutreachMaxx.app'],
    { env: { ...process.env, COPYFILE_DISABLE: '1' } }
  )
} else {
  assert.equal(process.arch, 'x64')
  if (process.platform === 'win32') select('nsis', '-setup.exe', 'win-x64.exe')
  else {
    assert.equal(process.platform, 'linux')
    select('appimage', '.AppImage', 'linux-x64.AppImage')
  }
}
