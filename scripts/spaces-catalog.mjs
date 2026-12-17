/* eslint-disable @typescript-eslint/explicit-function-return-type -- Plain JS data build script. */
// Offline data preparation only. Autocomplete uses these local tables without sending typed searches.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'

const root = fileURLToPath(new URL('../src/renderer/src/spaces/catalog/', import.meta.url))
const cache = resolve('artifacts/catalog')
await Promise.all([mkdir(root, { recursive: true }), mkdir(cache, { recursive: true })])
async function data(file, url) {
  const local = join(cache, file)
  try {
    return await readFile(local)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const res = await fetch(url)
  if (!res.ok) throw Error('Catalog download failed: ' + res.status)
  const body = Buffer.from(await res.arrayBuffer())
  await writeFile(local, body)
  return body
}
async function save(file, rows) {
  const seen = new Set()
  const lines = []
  for (const row of rows) {
    const fields = row.map((cell) =>
      String(cell ?? '')
        .replace(/[,;]+/g, ' · ')
        .replace(/\s+/g, ' ')
        .trim()
    )
    const key = fields[0].toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    lines.push(fields.join('\t').trimEnd())
  }
  console.log(file, lines.length)
  await writeFile(join(root, file + '.tsv'), lines.join('\n') + '\n')
}
const base = 'https://raw.githubusercontent.com/Hipo/university-domains-list/master/'
const places = 'https://download.geonames.org/export/dump/'
const list = JSON.parse(
  (await data('universities.json', base + 'world_universities_and_domains.json')).toString()
)
await writeFile(join(root, 'Hipo-LICENSE.txt'), await data('uni-license.txt', base + 'LICENSE.txt'))
const universities = list.map((u) => [u.name, u.alpha_two_code, u.domains?.[0] || ''])
await save('institutions', universities)
const readRows = async (src) =>
  (await src)
    .toString()
    .split('\n')
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.split('\t'))
const countries = await readRows(data('countries.txt', places + 'countryInfo.txt'))
const admin = await readRows(data('admin.txt', places + 'admin1CodesASCII.txt'))
const states = admin.map(([id, n]) => [n, id.split('.')[0], id])
await save('regions', [
  ...countries.map((r) => [r[4], r[0], r[1]]),
  ...states.filter((r) => r[1] === 'US'),
  ...states
])
const archive = await JSZip.loadAsync(await data('cities15000.zip', places + 'cities15000.zip'))
const cities = await readRows(archive.file('cities15000.txt').async('string'))
const names = new Map(admin.map(([id, n]) => [id, n]))
const towns = cities
  // Upstream sometimes leaves a redirect marker where a locality name was.
  .filter((row) => !/duplicate of|:\/\/|www\./i.test(row[1]))
  .sort((a, b) => Number(b[14]) - Number(a[14]))
  .map((r) => {
    const id = r[8] + '.' + r[10]
    const state = names.get(id) || ''
    const us = r[8] === 'US'
    return [r[1] + ' (' + (us ? r[10] : r[8]) + ')', us ? state : r[8], us ? 'US' : state]
  })
const distinct = [
  ...new Map(towns.toReversed().map((row) => [row[0].toLowerCase(), row])).values()
].toReversed()
for (const [index, name] of ['cities', 'more-cities', 'smaller-cities'].entries()) {
  await save(name, distinct.slice(index * 12000, (index + 1) * 12000))
}
