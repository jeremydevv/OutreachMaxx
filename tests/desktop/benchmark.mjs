// Alternating fresh-process pairs, with the same production UI and encrypted
// synthetic workspace. Do not start other WebKit windows while measuring.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { platform, arch } from 'node:os'
import { join, resolve } from 'node:path'

if (platform() !== 'darwin') throw Error('The footprint benchmark uses macOS libproc')
const dir = resolve('artifacts/desktop')
mkdirSync(dir, { recursive: true })
const trials = []
const iterations = 5
for (let run = 0; run < iterations; run++) {
  for (const host of run % 2 ? ['electron', 'tauri'] : ['tauri', 'electron']) {
    const args = ['tests/desktop/large.mjs', '--measure']
    if (host === 'electron') args.push('--electron')
    let output
    for (let retry = 0; retry <= 2; retry++) {
      try {
        output = execFileSync(process.execPath, args, {
          encoding: 'utf8',
          timeout: 45000,
          stdio: 'pipe'
        })
        break
      } catch (e) {
        if (retry === 2 || !/unexpected WebKit set/.test(String(e.stderr))) throw e
        console.warn('Overlapping WebKit activity. Repeating the sample.')
        await delay(1800)
      }
    }
    const data = JSON.parse(
      output
        .split('\n')
        .find((line) => line.startsWith('METRICS '))
        .slice(8)
    )
    trials.push({ run: run + 1, ...data })
    console.log(host, run + 1, data.initial.MiB, data.contacts.MiB, data.workspace.editMedianMs)
  }
}
const report = { platform: platform(), arch: arch(), trials, medians: {} }
for (const host of ['tauri', 'electron']) {
  const subset = trials.filter((x) => x.host === host)
  const median = (get) => subset.map(get).sort((a, b) => a - b)[Math.floor(subset.length / 2)]
  report.medians[host] = {
    welcomeMiB: median((d) => d.initial.MiB),
    contactsMiB: median((d) => d.contacts.MiB),
    firstSaveMs: median((d) => d.workspace.saveMs),
    loadMs: median((d) => d.workspace.loadMs),
    editMs: median((d) => d.workspace.editMedianMs),
    mountMs: median((d) => d.rows.mountedMs),
    filterMedianMs: median((d) => d.rows.filterMedianMs),
    filterP95Ms: median((d) => d.rows.filterP95Ms)
  }
}
writeFileSync(join(dir, 'benchmark.json'), JSON.stringify(report, null, 2))
console.log(report.medians)
