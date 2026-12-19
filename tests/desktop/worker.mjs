// Linked by the isolated service fixture only.
import '../fixtures/spaces-providers.mjs'
import '../../src/desktop/service.ts'
import { updateCredentials } from '../../src/main/credentials.ts'
import { readFileSync, existsSync, writeFileSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'

const root = dirname(process.env.OUTREACH_TEST_STATE)
let last = 0
const tick = setInterval(async () => {
  const path = join(root, 'control.json')
  if (!existsSync(path)) return
  const { id, kind } = JSON.parse(readFileSync(path, 'utf8'))
  if (id <= last) return
  last = id
  unlinkSync(path)
  let result = true
  if (kind === 'member')
    await updateCredentials((record) => {
      record.account = {
        token: 'A'.repeat(43),
        expires: Math.floor(Date.now() / 1000) + 3600,
        origin: 'https://dev.outreachmaxx.org'
      }
    })
  else if (kind === 'append') globalThis.appendPage = true
  else if (kind === 'pending') result = !!globalThis.releasePage
  else if (kind === 'release') {
    globalThis.releasePage()
    delete globalThis.releasePage
  } else if (kind === 'crash') process.exit(7)
  else throw Error('Unknown test control')
  writeFileSync(join(root, 'reply-' + id), JSON.stringify(result))
}, 25)
tick.unref()
