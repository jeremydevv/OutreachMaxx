import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
assert.match(version, /^\d+\.\d+\.\d+(?:-(?:beta|rc)\.\d+)?$/)
assert.equal(process.env.GITHUB_REF, 'refs/tags/v' + version, 'Tag must match package.json')
assert.equal(process.env.GITHUB_REPOSITORY, 'jeremydevv/OutreachMaxx')
const installers = ['mac-arm64.dmg', 'mac-x64.dmg', 'linux-x64.AppImage', 'win-x64.exe']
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
