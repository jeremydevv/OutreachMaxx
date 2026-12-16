import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const directory = await mkdtemp(join(tmpdir(), 'college-directory-'))
const state = { urls: [] }
const id = 'college_' + Math.random().toString(36).slice(2)
globalThis[id] = state
const html =
  '<div class="col"><h5 class="card-title emp-name">Ada Example</h5><h6 class="emp-title">Associate Professor, Ph.D.</h6><div>Specialty: Water Quality<br></div><a href="mailto:ada@example.edu">Email</a></div><div class="col"><h5 class="emp-name">Staff Example</h5><h6 class="emp-title">Technician</h6><a href="mailto:staff@example.edu">Email</a></div>'
const result = await build({
  entryPoints: ['src/main/college-directory.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  plugins: [
    {
      name: 'college-response',
      setup(b) {
        b.onResolve({ filter: /^\.\/research$/ }, () => ({
          path: 'research',
          namespace: 'fixture'
        }))
        b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
          contents: `export async function readUniversityPage(url){globalThis[${JSON.stringify(id)}].urls.push(url);return ${JSON.stringify(html)}}`
        }))
      }
    }
  ]
})
const file = join(directory, 'college.mjs')
await writeFile(file, result.outputFiles[0].text)
const college = await import(pathToFileURL(file))
test('college directory cards retain exact source identity and exclude non-faculty staff', () => {
  const profiles = college.parseIfasDirectory(
    html,
    'https://directory.ifas.ufl.edu/searchdir?SearchEmp=water'
  )
  assert.equal(profiles.length, 1)
  assert.equal(profiles[0].name, 'Ada Example')
  assert.deepEqual(profiles[0].emails, ['ada@example.edu'])
  assert.equal(profiles[0].researchExcerpt, 'Specialty: Water Quality')
  assert.equal(profiles[0].role, 'Associate Professor, Ph.D.')
})
test('official college search applies keywords or target names without inventing URL templates', async () => {
  const profiles = await college.collegeDirectoryPages({
    query: 'water quality, Python',
    institution: 'University of Florida',
    location: 'Florida',
    remote: false,
    role: 'Professor'
  })
  assert.equal(profiles.length, 1)
  const request = new URL(state.urls[0])
  assert.equal(request.origin, 'https://directory.ifas.ufl.edu')
  assert.equal(request.pathname, '/searchdir')
  assert.equal(request.searchParams.get('SearchEmp'), 'water quality')
  assert.equal(request.searchParams.get('expertise'), 'ON')
  assert.deepEqual(
    await college.collegeDirectoryPages({
      query: 'water',
      institution: 'An unsupported institution',
      location: '',
      remote: false
    }),
    []
  )
})

test('official contacts are emitted before the next directory request, once per email', async () => {
  const seen = []
  const before = state.urls.length
  await college.collegeDirectoryPages(
    {
      query: 'water',
      targets: 'Ada,Grace',
      institution: 'University of Florida',
      location: '',
      remote: false
    },
    async (page) => {
      seen.push({ email: page.emails[0], requests: state.urls.length - before })
    }
  )
  assert.deepEqual(seen, [{ email: 'ada@example.edu', requests: 1 }])
  assert.equal(state.urls.length - before, 2)
})
