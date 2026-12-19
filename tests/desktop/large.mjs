import { execFileSync } from 'node:child_process'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { fixture, launch, repeatReopen } from './window.mjs'

const dir = await mkdtemp(join(tmpdir(), 'omx-tauri-large-'))
const compact = process.argv.includes('--compact')
const stress = process.argv.includes('--stress')
const count = (stress ? 10000 : 2000) + Number(compact)
const comparison = process.argv.includes('--electron')
const measure = process.argv.includes('--measure')
const host = comparison ? 'electron' : 'tauri'
let app
const memory = async (before) => {
  if (!measure) return
  await delay(1350)
  const sample = () =>
    JSON.parse(
      execFileSync('python3', ['tests/desktop/footprint.py', String(app.child.pid), host, before], {
        encoding: 'utf8'
      })
    )
  const results = []
  for (let i = 0; i < 3; i++) {
    results.push(sample())
    await delay(150)
  }
  return results.sort((a, b) => a.MiB - b.MiB)[1]
}
try {
  await writeFile(join(dir, 'fixture.json'), '{}')
  const previous = measure
    ? execFileSync('python3', ['tests/desktop/footprint.py'], { encoding: 'utf8' }).trim()
    : ''
  if (comparison) app = await (await import('./electron.mjs')).reference(dir)
  else {
    await fixture(dir)
    app = await launch(dir)
  }
  await app.evaluate(async () => {
    const until = Date.now() + 5500
    while (!document.querySelector('.account-entry__local') && Date.now() < until)
      await new Promise((r) => setTimeout(r, 20))
    if (!document.querySelector('.account-entry__local')) throw Error('Welcome did not render')
    await document.fonts.ready
  })
  const initial = await memory(previous)
  const measured = await app.evaluate(
    async ({ total, compact }) => {
      const api = window.outreachmaxx.spaces
      const p = await api.load()
      if (p.saved) throw Error('Expected a new profile')
      const people = Array.from({ length: total }, (_, i) => ({
        id: crypto.randomUUID(),
        name: (i === total - 1 ? 'Zxlast' : 'Fixture') + ' ' + i,
        email: 'synthetic-' + i + '@example.invalid',
        org: 'Fixture University',
        role: 'Professor',
        area: 'Language and memory',
        region: 'New York',
        score: i === total - 1 ? 1 : 60 + (i % 39),
        website: 'https://example.invalid/department/' + i,
        decision: 'Ready',
        messages: [],
        tags: [],
        source: 'Published directory',
        rationale: 'Public source',
        unread: false,
        batchId: 'batch',
        notes: '',
        evidence: { roleConfirmed: true, emailConfirmed: true }
      }))
      const saved = {
        profile: {
          name: 'Demo Student',
          interests: 'Memory',
          level: 'High school',
          school: 'Fixture School',
          projects: '',
          signature: 'Demo'
        },
        prefs: {
          theme: 'Light',
          sender: 'Gmail:',
          accounts: [],
          chatgpt: false,
          sorting: true,
          archiveDays: 14
        },
        spaces: [
          {
            id: crypto.randomUUID(),
            name: 'Growth',
            goal: 'Research',
            mode: 'Manual',
            size: 20,
            topics: 'Memory',
            role: 'Professors',
            location: 'United States',
            source: 'Faculty directories',
            level: 'High school',
            people,
            batches: [],
            searches: []
          }
        ]
      }
      if (compact) {
        saved.prefs.compact = true
        saved.prefs.theme = 'Dark'
        // Force a multi-line entry near the top when sorted by score.
        people[38].area = 'Language and memory, speech perception and multilingual learning'
      }
      const start = performance.now()
      const json = JSON.stringify(saved)
      await api.save({ revision: 0, json, files: [] })
      const savedMs = performance.now() - start
      const result = await api.load()
      if (result.saved.json !== json) throw Error('Workspace failed to round-trip')
      const loadMs = performance.now() - start - savedMs
      let revision = result.saved.revision,
        updated = json
      const timings = []
      for (let i = 0; i < 9; i++) {
        people[Math.floor(total / 2)].notes = 'Sample field note 📚 ' + i
        updated = JSON.stringify(saved)
        const tick = performance.now()
        revision = await api.save({ revision, json: updated, files: [] })
        timings.push(Math.round(performance.now() - tick))
      }
      const check = await api.load()
      if (check.saved.json !== updated || check.saved.revision !== revision)
        throw Error('Edit did not round-trip')
      let rejected = false
      try {
        await api.save({ revision: revision - 1, json: updated, files: [] })
      } catch {
        rejected = true
      }
      if (!rejected) throw Error('Stale edit accepted')
      return {
        bytes: json.length,
        saveMs: Math.round(savedMs),
        loadMs: Math.round(loadMs),
        editMedianMs: timings.sort((a, b) => a - b)[4],
        timings
      }
    },
    { total: count, compact }
  )
  console.log('Workspace', measured)
  if (stress && !measure && !comparison && process.platform === 'darwin') {
    // Compare all bytes on each cycle without serializing a multi-megabyte
    // workspace again across the test harness's result channel.
    const snapshot = async () => {
      const { saved } = await window.outreachmaxx.spaces.load()
      const bytes = new TextEncoder().encode(saved.json)
      const hash = await crypto.subtle.digest('SHA-256', bytes)
      const people = JSON.parse(saved.json).spaces[0].people
      return {
        revision: saved.revision,
        count: people.length,
        note: people[Math.floor(people.length / 2)].notes,
        hash: Array.from(new Uint8Array(hash))
      }
    }
    const expected = await app.evaluate(snapshot)
    assert.equal(expected.revision, 10)
    assert.equal(expected.count, count)
    assert.equal(expected.note, 'Sample field note 📚 8')
    await repeatReopen(app, 50, snapshot, expected)
  }
  const summary = await app.evaluate(
    async ({ total, measure }) => {
      const find = (selector) => document.querySelector(selector)
      const wait = async (get, label) => {
        const end = Date.now() + 2200
        do {
          const node = get()
          if (node) return node
          await new Promise((r) => setTimeout(r, 16))
        } while (Date.now() < end)
        throw Error('Missing ' + label + ' on ' + document.body.innerText.slice(0, 150))
      }
      const rows = () => document.querySelectorAll('.ox-contact-row:not(.ox-column-head)')
      ;(await wait(() => find('.account-entry__local'), 'Continue locally')).click()
      await wait(() => find('.ox-home'), 'Home')
      const button = (
        await wait(
          () =>
            [...document.querySelectorAll('.ox-nav>span')].find(
              (node) => node.textContent.trim() === 'Contacts'
            ),
          'Contacts'
        )
      ).parentElement
      // Stop the clock at the first populated list and a synchronous layout
      // read. A polling interval can otherwise add almost an entire frame.
      const mountedMs = await new Promise((resolve, reject) => {
        const observer = new MutationObserver(() => {
          const visible = rows()
          if (visible.length <= 7) return
          visible[0].getBoundingClientRect()
          const elapsed = performance.now() - start
          observer.disconnect()
          clearTimeout(timeout)
          resolve(elapsed)
        })
        const timeout = setTimeout(() => {
          observer.disconnect()
          reject(Error('No contact list'))
        }, 3500)
        observer.observe(document.body, { subtree: true, childList: true })
        const start = performance.now()
        button.click()
      })
      const last = () => find('[aria-posinset="' + total + '"]')
      const mounted = rows().length
      if (mounted > 55 || last()) throw Error('The whole contact list was rendered')
      const input = find('input[aria-label="Filter contacts"]')
      const filter = (value) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      }
      filter('Zxlast')
      await wait(
        () => rows().length === 1 && rows()[0].innerText.includes('Zxlast'),
        'filtered last row'
      )
      filter('')
      await wait(() => rows().length > 7, 'clear filter')
      const box = find('.ox-screen')
      const edits = []
      if (measure) {
        // Time input dispatch through the committed DOM and a layout read,
        // without folding animation frames or the test polling interval into it.
        const timedFilter = (value) =>
          new Promise((resolve, reject) => {
            const observer = new MutationObserver(() => {
              const updated = rows()
              if (
                value
                  ? updated.length !== 1 || !updated[0].innerText.includes('Zxlast')
                  : updated.length < 8
              )
                return
              updated[0].getBoundingClientRect()
              const elapsed = performance.now() - sent
              observer.disconnect()
              clearTimeout(timeout)
              resolve(elapsed)
            })
            const timeout = setTimeout(() => {
              observer.disconnect()
              reject(Error('No filter result'))
            }, 3000)
            observer.observe(box, { childList: true, subtree: true, characterData: true })
            const sent = performance.now()
            filter(value)
          })
        for (let i = 0; i < 10; i++) {
          edits.push(await timedFilter('Zxlast'))
          edits.push(await timedFilter(''))
        }
        edits.sort((a, b) => a - b)
      }
      const first = rows()[0].querySelector('input')
      first.focus({ preventScroll: true })
      first.click()
      await wait(() => first.checked, 'first checked')
      const move = (y) => {
        box.scrollTop = y
        box.dispatchEvent(new Event('scroll'))
      }
      move(box.scrollHeight)
      await wait(
        () => last() && last().getBoundingClientRect().top < box.getBoundingClientRect().bottom,
        'final visible row'
      )
      if (document.activeElement !== first || !first.isConnected || !first.checked)
        throw Error('Lost selection or focus')
      const end = last().querySelector('input')
      end.click()
      const all = find('input[aria-label="Select visible contacts"]')
      all.click()
      await wait(() => all.checked && end.checked, 'select all')
      move(box.scrollHeight / 2)
      await wait(
        () =>
          [...rows()].some((x) => Number(x.parentElement.dataset.index) === Math.floor(total / 2)),
        'middle'
      )
      if ([...rows()].some((x) => !x.querySelector('input').checked))
        throw Error('Missed a row in select all')
      move(0)
      await wait(() => rows().length > 7 && !last(), 'scroll back')
      all.click()
      await wait(() => !first.checked && !all.checked, 'clear selection')
      return {
        mounted,
        total: Number(find('.ox-contacts .ox-count').textContent.replace(/,/g, '')),
        mountedMs: Math.round(mountedMs * 10) / 10,
        ...(measure
          ? {
              filterP95Ms: Math.round(edits[18] * 10) / 10,
              filterMedianMs: Math.round((edits[9] + edits[10]) * 5) / 10
            }
          : {})
      }
    },
    { total: count, measure }
  )
  assert.equal(summary.total, count)
  console.log('Contact rows', summary)
  if (compact && !comparison) {
    for (const [width, height] of [
      [1920, 1080],
      [1120, 760],
      [800, 600]
    ]) {
      await app.send('size', { width, height })
      await delay(210)
      for (const edge of ['top', 'bottom']) {
        // A new measurement can change the final scroll extent.
        for (let pass = 0; pass < 2; pass++) {
          await app.evaluate((edge) => {
            const box = document.querySelector('.ox-screen')
            box.scrollTop = edge === 'top' ? 0 : box.scrollHeight
            box.dispatchEvent(new Event('scroll'))
          }, edge)
          await delay(170)
        }
        const result = await app.evaluate(() => {
          const view = document.querySelector('.ox-screen').getBoundingClientRect()
          const rows = [...document.querySelectorAll('.ox-contact-row:not(.ox-column-head)')].map(
            (row) => ({
              index: Number(row.parentElement.dataset.index),
              box: row.getBoundingClientRect()
            })
          )
          let gap = 0
          for (let i = 1; i < rows.length; i++) {
            const prev = rows[i - 1],
              next = rows[i]
            // Focus can keep a single row mounted outside the visible range.
            if (prev.index + 1 === next.index)
              gap = Math.max(gap, Math.abs(next.box.top - prev.box.bottom))
          }
          const visible = rows.filter(({ box }) => box.top < view.bottom && box.bottom > view.top)
          return { gap, first: visible[0]?.index, last: visible.at(-1)?.index }
        })
        const label = 'Compact ' + width + ' ' + edge
        assert.equal(
          edge === 'top' ? result.first : result.last,
          edge === 'top' ? 0 : count - 1,
          label
        )
        assert.ok(result.gap <= 0.04, label + ' row gap or overlap of ' + result.gap + 'px')
      }
    }
    console.log('Compact rows stay contiguous after scrolling and resizing.')
  }
  await delay(100)
  if (measure)
    console.log(
      'METRICS ' +
        JSON.stringify({
          host,
          initial,
          contacts: await memory(previous),
          workspace: measured,
          rows: summary
        })
    )
  assert.deepEqual(app.errors, [])
} finally {
  if (app) {
    if (app.errors.length) console.error(app.errors.slice(-2))
    await app.close()
  }
  await rm(dir, { recursive: true, force: true })
}
