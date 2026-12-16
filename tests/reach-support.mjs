import { execFileSync } from 'node:child_process'
import { build } from 'esbuild'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomBytes } from 'node:crypto'
const root = resolve('.')
export async function setupReach(synthetic = true) {
  const scratch = await mkdtemp(join(tmpdir(), 'outreach-reach-'))
  const cleanup = () => rm(scratch, { recursive: true, force: true })
  try {
    const file = join(scratch, 'out/spaces-tools/directory.mjs')
    await build({
      entryPoints: ['src/main/reach.ts'],
      outfile: file,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22'
    })
    const api = await import(pathToFileURL(file).href)
    const original = api.helperDirectory(root)
    const directory = synthetic ? api.helperDirectory(scratch) : original
    if (synthetic) {
      const ext = process.platform === 'win32' ? '.exe' : ''
      await mkdir(directory, { recursive: true })
      await copyFile(
        join(original, 'reach-evidence' + ext),
        join(directory, 'reach-evidence' + ext)
      )
      await writeFile(join(directory, '.synthetic-reach'), 'test only')
      execFileSync(
        'go',
        ['test', '-mod=readonly', '-c', '-o', join(directory, 'reach' + ext), '.'],
        { cwd: join(root, 'native/reach'), stdio: 'inherit' }
      )
    }
    const runtime = {
      directory,
      cache: { path: join(scratch, 'test.db'), key: randomBytes(32).toString('base64') }
    }
    return { ...api, root, scratch, runtime, cleanup }
  } catch (err) {
    await cleanup()
    throw err
  }
}
export const water = {
  topics: 'water',
  institution: 'University of Florida',
  roles: 'Professors',
  locations: 'Florida',
  all: false,
  sources: 'Faculty directories',
  keywords: ''
}
export const astra = {
  ...water,
  topics: 'Sleep, memory, adolescent development',
  institution: '',
  locations: 'United States'
}
