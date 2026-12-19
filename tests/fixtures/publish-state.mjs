import { renameSync, writeFileSync } from 'node:fs'

// The driver and the isolated provider run in separate processes. A poll
// must see a complete snapshot even while the other process records a send.
export function publishState(path, value) {
  const temp = path + '.' + process.pid + '.tmp'
  writeFileSync(temp, JSON.stringify(value), { mode: 0o600 })
  renameSync(temp, path)
}
