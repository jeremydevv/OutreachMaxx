import { providerTarget } from './provider-target.js'

const pendingRequestSlot = 'outreach.pending.v1'
const valid = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{43}$/.test(id)

export function forgetRequest(id) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(pendingRequestSlot))
    if (!id || saved?.id === id) sessionStorage.removeItem(pendingRequestSlot)
  } catch {
    /* Storage can be unavailable in a restricted browser. */
  }
}

// Only the two desktop routes consume fragments. Ordinary page anchors, including
// policy sections and release links, must survive the initial module load.
export function readHandoff(path) {
  const url = new URL(location.href)
  const error = url.searchParams.get('error')
  const fragment = new URLSearchParams(url.hash.slice(1))
  const desktop = path === '/desktop/authorize'
  const provider = path === '/desktop/connect'
  // All account URLs are transient. Keep callback information out of history.
  if (url.search || url.hash || url.pathname !== path) history.replaceState(null, '', path)
  if (provider) return { target: providerTarget(fragment) }
  if (!desktop) return { error }
  let id = null,
    temporary = false
  if (url.hash) {
    forgetRequest()
    if (fragment.size === 1 && valid(fragment.get('request'))) {
      id = fragment.get('request')
      try {
        sessionStorage.setItem(pendingRequestSlot, JSON.stringify({ id, expires: Date.now() + 300000 }))
      } catch {
        temporary = true
      }
    }
  } else {
    try {
      const saved = JSON.parse(sessionStorage.getItem(pendingRequestSlot))
      if (valid(saved?.id) && saved.expires > Date.now()) id = saved.id
      else forgetRequest()
    } catch {
      /* A new request can still work with an existing browser session. */
    }
  }
  return { id, error, temporary }
}
