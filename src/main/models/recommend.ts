import type { DeviceModel } from '../../preload/spaces'

// Conservative app budgets for one model, a 4k context and other desktop apps.
// Keep a gigabyte free for normal use after the download.
export function recommend(
  memory: number,
  free: number,
  catalog: DeviceModel[]
): string | undefined {
  // Prefer a responsive writer for a batch. Do not consume the user's spare RAM
  // just because the largest weights fit on disk.
  const preference = [
    'qwen35-4b',
    'qwen35-9b',
    'ministral-14b',
    'ministral-8b',
    'ministral-3b',
    'qwen35-2b',
    'qwen35-08b'
  ]
  return preference.find((id) =>
    catalog.some(
      (m) =>
        m.id === id && m.ram <= memory && (m.installed || m.bytes - m.partial + 1024 ** 3 <= free)
    )
  )
}
