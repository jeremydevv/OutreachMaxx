// Optional package test. Run after a desktop build with the local compute libraries.
// An optional directory of pinned header files keeps the test fully offline.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const build = 'b13358'
const headers = {
  'ggml-alloc.h': 'd759012aa9a7ec0bc9b23a690d17bb42d56d839b2131d7ac3e65d45f764eac84',
  'ggml-backend.h': 'b0068c964884b3dbbb39f9101dfaca0a1397cca78c993794b959462c9d5ac73a',
  'ggml-blas.h': 'e76cb8594dc9866d99e7d63191b9fff6ab8b50244b4a28ce3af0f962964a6b5b',
  'ggml-cpu.h': '316279e004cdeb8e6ef78599acb602bf79a8abdf897fed9fd1914808c1518c6e',
  'ggml-metal.h': '322f36cd30f3e9e7aad7b5b9bc63078012fd0b7706ac4e24f5721b604f3d8980',
  'ggml.h': '3cedc5268f4e9be342a0ca67c20ef2b2fb813c91b8ac544d784605ad38be2849'
}
const mac = process.platform === 'darwin' && process.arch === 'arm64'
const linux = process.platform === 'linux' && process.arch === 'x64'
assert(mac || linux, 'Requires Apple silicon or an x64 Linux build with a local backend')
assert(process.argv.length <= 3, 'Pass only the optional header directory')
const staging = await readFile(join(root, 'scripts/stage-local-inference.mjs'), 'utf8')
assert(staging.includes("const build = '" + build + "'"), 'Update headers for the new engine')
const engine = await realpath(
  join(
    root,
    'src-tauri/target/release',
    mac ? 'bundle/macos/OutreachMaxx.app/Contents/Resources' : '.',
    'runtime/inference'
  )
)
const binaries = mac
  ? ['base', 'cpu', 'blas', 'metal'].map((name) => join(engine, 'libggml-' + name + '.1.dylib'))
  : ['libggml.so.1', 'libggml-base.so.1'].map((name) => join(engine, name))
if (mac)
  for (const file of binaries) execFileSync('/usr/bin/codesign', ['--verify', '--strict', file])
const dir = await mkdtemp(join(await realpath(tmpdir()), 'outreach-compute-'))
try {
  const source = process.argv[2]
  for (const [file, sha256] of Object.entries(headers)) {
    const content = source
      ? await readFile(join(source, file))
      : execFileSync('/usr/bin/curl', [
          '--disable',
          '--fail',
          '--silent',
          '--show-error',
          '--max-time',
          '30',
          '--retry',
          '2',
          'https://raw.githubusercontent.com/ggml-org/llama.cpp/' + build + '/ggml/include/' + file
        ])
    assert.equal(createHash('sha256').update(content).digest('hex'), sha256, file + ' checksum')
    await writeFile(join(dir, file), content)
  }
  const binary = join(dir, 'compute')
  execFileSync(mac ? '/usr/bin/xcrun' : '/usr/bin/cc', [
    ...(mac ? ['clang'] : []),
    '-O2',
    '-ffp-contract=off',
    '-std=c11',
    '-Wall',
    '-Werror',
    '-I',
    dir,
    join(import.meta.dirname, 'compute.c'),
    ...binaries,
    '-lm',
    '-Xlinker',
    '-rpath',
    '-Xlinker',
    engine,
    '-o',
    binary
  ])
  const run = spawnSync(binary, mac ? [] : [engine], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 60000,
    env: {
      HOME: dir,
      TMPDIR: dir,
      PATH: '/usr/bin:/bin',
      ...(mac ? { DYLD_PRINT_LIBRARIES: '1' } : { LD_DEBUG: 'libs', LD_LIBRARY_PATH: engine })
    }
  })
  if (run.error) throw run.error
  assert.equal(run.status, 0, run.stderr.slice(-1000))
  // Verify the exact package libraries were loaded even if Xcode or a local
  // package manager supplies a separate copy of the same libraries.
  for (const file of binaries) assert(run.stderr.includes(file), 'Missing packaged ' + file)
  const results = run.stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(results.length, mac ? 6 : 2)
  if (mac) assert.equal(results[2].description, 'Accelerate')
  else assert(run.stderr.includes(join(engine, 'libggml-cpu-')), 'No dynamic CPU backend loaded')
  for (let i = 0; i < results.length; i += 2) {
    const group = results.slice(i, i + 2)
    assert.deepEqual(
      group.map((row) => row.outputs),
      [49152, 18432]
    )
    assert(group.every((row) => row.maximumAbsoluteError === 0))
  }
  console.log(JSON.stringify({ build, results }, null, 2))
} finally {
  await rm(dir, { recursive: true, force: true })
}
