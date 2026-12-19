import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
assert.match(version, /^\d+\.\d+\.\d+(?:-(?:beta|rc)\.\d+)?$/)
assert.equal(process.env.GITHUB_REF, 'refs/tags/v' + version, 'Tag must match package.json')
assert.equal(process.env.GITHUB_REPOSITORY, 'jeremydevv/OutreachMaxx')
const updates = {
  'darwin-aarch64': 'mac-arm64.app.tar.gz',
  'darwin-x86_64': 'mac-x64.app.tar.gz',
  'linux-x86_64': 'linux-x64.AppImage',
  'windows-x86_64': 'win-x64.exe'
}
const installers = ['mac-arm64.dmg', 'mac-x64.dmg', ...Object.values(updates)]
  .map((suffix) => 'OutreachMaxx-' + version + '-' + suffix)
  .sort()
assert.deepEqual(readdirSync('installers').sort(), installers)
const checksums = []
for (const name of installers) {
  const file = join('installers', name)
  assert.ok(statSync(file).size > 1024 * 1024, 'Unexpected installer size')
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(file)) digest.update(chunk)
  checksums.push(digest.digest('hex') + '  ' + name)
}
writeFileSync('installers/SHA256SUMS.txt', checksums.join('\n') + '\n', { flag: 'wx' })

const platforms = {}
for (const [target, suffix] of Object.entries(updates)) {
  const name = 'OutreachMaxx-' + version + '-' + suffix
  const path = join('installers', name)
  execFileSync('node_modules/.bin/tauri', ['signer', 'sign', '--app-version', version, path], {
    stdio: 'ignore'
  })
  const signature = readFileSync(path + '.sig', 'utf8').trim()
  assert.ok(signature.length > 100)
  platforms[target] = {
    signature,
    url: 'https://github.com/jeremydevv/OutreachMaxx/releases/download/v' + version + '/' + name
  }
}
writeFileSync('installers/latest.json', JSON.stringify({ version, platforms }, null, 2) + '\n', {
  flag: 'wx'
})
