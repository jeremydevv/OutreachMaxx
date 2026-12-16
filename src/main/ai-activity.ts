let active = 0
const listeners = new Set<(active: boolean) => void>()

export function aiActive(): boolean {
  return active > 0
}
export function onAiActivity(listener: (active: boolean) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export async function trackAi<T>(task: () => Promise<T>): Promise<T> {
  active++
  if (active === 1) listeners.forEach((listener) => listener(true))
  try {
    return await task()
  } finally {
    active--
    if (active === 0) listeners.forEach((listener) => listener(false))
  }
}
