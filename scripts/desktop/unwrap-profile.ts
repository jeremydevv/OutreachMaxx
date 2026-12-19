// Run by the old desktop runtime alone. There is no renderer, open port,
// clipboard, or IPC containing the profile key.
import { app, safeStorage } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openProfileKey } from '../../src/desktop/profile-key'

const channel = process.argv.at(-1)
if (channel !== '--development' && channel !== '--production')
  throw Error('Choose a release channel.')
const name = channel === '--development' ? 'OutreachMaxx Development' : 'OutreachMaxx Desktop'
const dir = join(app.getPath('appData'), name)
function active(): boolean {
  try {
    const pid = Number(readFileSync(join(dir, '.desktop-owner'), 'utf8'))
    if (!Number.isSafeInteger(pid) || pid <= 0) return false
    process.kill(pid, 0)
    return true
  } catch (error) {
    return !['ENOENT', 'ESRCH'].includes((error as NodeJS.ErrnoException).code || '')
  }
}

async function run(): Promise<void> {
  if (!existsSync(join(dir, 'profile-key.enc'))) {
    console.log('No previous profile key to import in this channel.')
    app.exit(0)
    return
  }
  app.setPath('userData', dir)
  app.setPath('sessionData', dir)
  app.setName(name)
  if (!app.requestSingleInstanceLock() || active()) throw Error('Close both desktop clients first.')
  await app.whenReady()
  if (
    !safeStorage.isEncryptionAvailable() ||
    (process.platform === 'linux' &&
      !['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].includes(
        safeStorage.getSelectedStorageBackend()
      ))
  )
    throw Error('Unlock your credential store.')
  const key = openProfileKey(dir, (encrypted) => safeStorage.decryptString(encrypted))
  key.fill(0)
  console.log(
    'Profile key verified. The original key envelope and encrypted records are unchanged.'
  )
  app.exit(0)
}

void run().catch(() => {
  console.error(
    'Could not import this profile. Close both clients and unlock your credential store before retrying.'
  )
  app.exit(1)
})
