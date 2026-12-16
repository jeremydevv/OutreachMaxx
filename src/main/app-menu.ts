import { Menu, MenuItem, shell } from 'electron'

export const releasesURL = 'https://github.com/jeremydevv/OutreachMaxx/releases'

export function installMenu(openSettings: () => void): void {
  const menu = Menu.getApplicationMenu()
  const primary = menu?.items[0]?.submenu
  if (!menu || !primary) return

  const offset = process.platform === 'darwin' ? 1 : 0
  primary.insert(
    offset,
    new MenuItem({
      id: 'spaces-settings',
      label: 'Settings…',
      accelerator: 'CommandOrControl+,',
      enabled: false,
      click: openSettings
    })
  )
  primary.insert(
    offset + 1,
    new MenuItem({
      label: 'View releases on GitHub',
      click: () => {
        void shell.openExternal(releasesURL).catch(() => undefined)
      }
    })
  )
  primary.insert(offset + 2, new MenuItem({ type: 'separator' }))
  Menu.setApplicationMenu(menu)
}
