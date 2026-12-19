// Each capture targets the test process inside its own virtual display.
// No screenshot is taken from the user's desktop or an existing app.
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

if (process.platform !== 'linux') throw Error('Run this comparison on Linux with Xvfb.')
process.chdir(resolve(import.meta.dirname, '../..'))
const env = {
  ...process.env,
  GDK_BACKEND: 'x11',
  WEBKIT_DISABLE_DMABUF_RENDERER: '1',
  LIBGL_ALWAYS_SOFTWARE: '1'
}
delete env.WAYLAND_DISPLAY
delete env.AT_SPI_BUS_ADDRESS
execFileSync(
  'dbus-run-session',
  [
    '--',
    'xvfb-run',
    '-a',
    '-s',
    '-screen 0 2304x1440x24',
    '/bin/sh',
    '-ec',
    `openbox >/dev/null 2>&1 &
    wm=$!
    trap 'kill "$wm" 2>/dev/null || true' EXIT
    xdotool mousemove 2 2
    "$1" tests/desktop/check.mjs --x11`,
    'omx-test',
    process.execPath
  ],
  { stdio: 'inherit', env }
)
