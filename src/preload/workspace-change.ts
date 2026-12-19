import type { StoredSpace } from './spaces'

type Base = Pick<StoredSpace, 'json' | 'revision'>
type Change = Omit<StoredSpace, 'json'> & {
  change: { start: number; remove: number; size: number; insert: string }
}

// The renderer can send the changed span of a large, previously acknowledged
// record. Both ends use JS string offsets. Keep Unicode pairs intact in JSON.
export function workspaceTransfer(
  previous: Base | undefined,
  next: StoredSpace
): StoredSpace | Change {
  const after = next.json
  if (
    !previous ||
    previous.revision !== next.revision ||
    after.length < 128 * 1024 ||
    after.length > 32_000_000
  )
    return next
  const before = previous.json
  const length = Math.min(before.length, after.length)
  let start = 0
  while (start < length && before.charCodeAt(start) === after.charCodeAt(start)) start++
  if (start && /[\ud800-\udbff]/.test(before[start - 1])) start--
  let tail = 0
  while (
    tail < length - start &&
    before.charCodeAt(before.length - tail - 1) === after.charCodeAt(after.length - tail - 1)
  )
    tail++
  if (tail && /[\udc00-\udfff]/.test(before[before.length - tail])) tail--
  if (start + tail < after.length / 2) return next
  return {
    revision: next.revision,
    files: next.files,
    change: {
      start,
      remove: before.length - start - tail,
      size: before.length,
      insert: after.slice(start, after.length - tail)
    }
  }
}

export function restoreTransfer(current: Base | undefined, input: Change): StoredSpace {
  if (!current || input.revision !== current.revision || input.change?.size !== current.json.length)
    throw Error(
      'This workspace changed in another window. Reopen Spaces to use the latest version.'
    )
  const { start, remove, insert, size } = input.change
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(remove) ||
    start < 0 ||
    remove < 0 ||
    start > size ||
    remove > size - start ||
    typeof insert !== 'string' ||
    size - remove + insert.length > 32_000_000
  )
    throw Error('Invalid workspace change.')
  return {
    revision: input.revision,
    files: input.files,
    json: current.json.slice(0, start) + insert + current.json.slice(start + remove)
  }
}
