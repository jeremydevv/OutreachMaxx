/* eslint-disable @typescript-eslint/explicit-function-return-type -- Native build/test driver */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { buildReach } from './build-reach.mjs'
import { attribution } from '../tests/reach-attribution.mjs'
const root = resolve(import.meta.dirname, '..')
const native = join(root, 'native/reach')
const rust = join(native, 'evidence')
const env = { ...process.env, CARGO_TARGET_DIR: join(root, '.runtime/build/reach-rust') }
const bench = process.argv.includes('--benchmark')
const run = (exe, args, cwd = native) => execFileSync(exe, args, { cwd, stdio: 'inherit', env })
buildReach()
if (!bench) {
  run('cargo', ['fmt', '--check'], rust)
  run('cargo', ['clippy', '--locked', '--all-targets', '--', '-D', 'warnings'], rust)
  run('cargo', ['test', '--locked', '-j', '3'], rust)
  run('go', ['mod', 'verify'])
  run('go', ['vet', '-mod=readonly', './...'])
  run('go', [
    'test',
    '-mod=readonly',
    ...(process.argv.includes('--race') ? ['-race'] : []),
    '-count=1',
    './...'
  ])
  run(process.execPath, ['tests/reach-process.mjs'], root)
}
const quality = await attribution()
if (bench) {
  const raw = execFileSync(
    'go',
    ['test', '-mod=readonly', '-run', '^TestReplayBenchmark$', '-count=1', '-v', '.'],
    {
      cwd: native,
      env: { ...env, REACH_BENCHMARK: '1' },
      encoding: 'utf8'
    }
  )
  const result = raw.split('\n').find((line) => line.startsWith('REACH_TIMINGS '))
  if (!result) throw Error('Timing output unavailable')
  const timings = JSON.parse(result.slice('REACH_TIMINGS '.length))
  const dir = join(root, 'artifacts')
  mkdirSync(dir, { recursive: true })
  const metadata = {
    at: new Date().toISOString(),
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    go: execFileSync('go', ['version'], { encoding: 'utf8' }).trim(),
    rust: execFileSync('rustc', ['--version'], { encoding: 'utf8' }).trim()
  }
  writeFileSync(
    join(dir, 'reach-benchmark.json'),
    JSON.stringify({ metadata, timings, quality }, null, 2) + '\n'
  )
  console.log(timings)
  // The benchmark is opt-in. Check broad relative regression bounds on the same
  // host while keeping absolute wall-clock thresholds out of normal tests.
  if (
    timings.mixed.rolling3.totalP50Ms > timings.mixed.fixed3.totalP50Ms * 0.9 ||
    timings.uniform.rolling3.totalP50Ms > timings.uniform.fixed3.totalP50Ms * 1.25 ||
    timings.page.reopen10.totalP50Ms >= timings.page.cold10.totalP50Ms
  ) {
    throw Error(
      'Replay regression. Check artifacts/reach-benchmark.json and repeat on an idle machine.'
    )
  }
  run(process.execPath, ['tests/reach-workspace.mjs'], root)
  run('go', [
    'test',
    '-mod=readonly',
    '-run',
    '^$',
    '-bench',
    '^BenchmarkReopen$',
    '-benchtime=21x',
    '-count=3',
    '.'
  ])
  console.log(
    'PASS quality and timing checks. Saved artifacts/reach-benchmark.json and artifacts/reach-workspace.json'
  )
}
