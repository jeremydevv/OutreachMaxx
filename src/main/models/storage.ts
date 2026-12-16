import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, rename, rm, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import catalog from './catalog.json'
import type { ModelTransfer } from '../../preload/spaces'

export type Model = (typeof catalog)[number]
export const models: readonly Model[] = catalog
export function modelFor(id: string): Model {
  const model = models.find((item) => item.id === id)
  if (!model) throw Error('Choose a model from the list.')
  return model
}
export function modelPath(root: string, model: Model): string {
  return join(root, model.id + '-' + model.sha256.slice(0, 12) + '.gguf')
}

async function info(file: string): Promise<{ size: number; stamp: string } | undefined> {
  try {
    const record = await lstat(file, { bigint: true })
    if (!record.isFile() || record.nlink !== 1n)
      throw Error('This model file needs to be replaced.')
    return {
      size: Number(record.size),
      stamp: [record.dev, record.ino, record.size, record.mtimeNs, record.ctimeNs].join(':')
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
}
const checked = new Map<string, string>()
const damaged = new Map<string, string>()
export async function onDisk(
  root: string,
  model: Model
): Promise<{ installed: boolean; partial: number; damagedBytes?: number }> {
  const file = modelPath(root, model)
  const [full, part] = await Promise.all([info(file), info(file + '.part')])
  const broken = full && (full.size !== model.bytes || damaged.get(file) === full.stamp)
  return {
    installed: !!full && !broken,
    partial: part?.size ?? 0,
    ...(broken ? { damagedBytes: full.size } : {})
  }
}
export async function freeDisk(root: string): Promise<number> {
  await mkdir(root, { recursive: true, mode: 0o700 })
  const data = await statfs(root)
  return data.bavail * data.bsize
}
export async function forget(root: string, model: Model): Promise<void> {
  const file = modelPath(root, model)
  checked.delete(file)
  damaged.delete(file)
  await rm(file + '.part', { force: true })
  await rm(file, { force: true })
}
export async function verifyModel(
  file: string,
  model: Model,
  signal: AbortSignal,
  progress?: (size: number) => void
): Promise<boolean> {
  signal.throwIfAborted()
  const before = await info(file)
  if (before?.size !== model.bytes) return false
  if (checked.get(file) === before.stamp) return true
  if (damaged.get(file) === before.stamp) return false
  const hash = createHash('sha256')
  let size = 0
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    for await (const chunk of handle.createReadStream({
      signal,
      highWaterMark: 1024 * 1024,
      autoClose: false
    })) {
      hash.update(chunk)
      size += chunk.length
      progress?.(size)
    }
  } finally {
    await handle.close()
  }
  signal.throwIfAborted()
  if ((await info(file))?.stamp !== before.stamp) return false
  if (hash.digest('hex') !== model.sha256) {
    damaged.set(file, before.stamp)
    return false
  }
  damaged.delete(file)
  checked.set(file, before.stamp)
  return true
}

function sourceAllowed(u: URL): boolean {
  return (
    u.protocol === 'https:' &&
    !u.username &&
    !u.password &&
    !u.port &&
    (u.hostname === 'huggingface.co' ||
      u.hostname.endsWith('.hf.co') ||
      u.hostname.endsWith('.huggingface.co'))
  )
}

// Never forward cookies, app credentials, or a custom URL from the renderer.
// Only the checked-in revision and filename determine the request.
async function download(model: Model, offset: number, signal: AbortSignal): Promise<Response> {
  let url = new URL(
    'https://huggingface.co/' +
      model.repository +
      '/resolve/' +
      model.revision +
      '/' +
      model.filename
  )
  for (let hop = 0; hop < 5; hop++) {
    if (!sourceAllowed(url)) break
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      credentials: 'omit',
      cache: 'no-store',
      headers: offset
        ? { Range: 'bytes=' + offset + '-', 'Accept-Encoding': 'identity' }
        : { 'Accept-Encoding': 'identity' },
      signal
    })
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get('location')
      await res.body?.cancel()
      if (!location) break
      url = new URL(location, url)
      continue
    }
    return res
  }
  throw Error()
}

export async function install(
  root: string,
  model: Model,
  signal: AbortSignal,
  report: (transfer: ModelTransfer) => void,
  allowDownload: boolean
): Promise<void> {
  const file = modelPath(root, model),
    temp = file + '.part'
  const emit = (phase: ModelTransfer['phase'], bytes: number): void =>
    report({ id: model.id, phase, bytes, total: model.bytes })
  const free = await freeDisk(root)
  if (await verifyModel(file, model, signal, (size) => emit('checking', size))) return
  // The file may have changed since the picker opened. “Use” and “Load”
  // must stay offline even if the selected file is no longer usable.
  if (!allowDownload)
    throw Error('This model is missing or damaged. Download it again in Settings.')
  let offset = (await info(temp))?.size ?? 0
  if (offset > model.bytes) {
    await rm(temp)
    offset = 0
  }
  if (free < model.bytes - offset + 1024 ** 3)
    throw Error('Free up more disk space to download this model.')
  if (offset < model.bytes) {
    const deadline = new AbortController()
    const combined = AbortSignal.any([signal, deadline.signal])
    let clock: ReturnType<typeof setTimeout>
    const arm = (): void => {
      clearTimeout(clock)
      clock = setTimeout(() => deadline.abort(), 45_000)
    }
    arm()
    try {
      emit('downloading', offset)
      const res = await download(model, offset, combined)
      if (!res.body || ![200, 206].includes(res.status)) throw Error()
      if (res.status === 206) {
        if (
          res.headers.get('content-range') !==
          'bytes ' + offset + '-' + (model.bytes - 1) + '/' + model.bytes
        )
          throw Error()
      } else offset = 0
      if (
        res.headers.has('content-length') &&
        Number(res.headers.get('content-length')) !== model.bytes - offset
      )
        throw Error()
      const flags =
        constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_NOFOLLOW |
        (offset ? constants.O_APPEND : constants.O_TRUNC)
      const handle = await open(temp, flags, 0o600)
      try {
        if ((await handle.stat()).size !== offset) throw Error()
        const reader = res.body.getReader()
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          combined.throwIfAborted()
          if (offset + value.byteLength > model.bytes) throw Error()
          arm()
          await handle.writeFile(value)
          offset += value.byteLength
          emit('downloading', offset)
        }
        await handle.sync()
        if (offset !== model.bytes) throw Error()
      } finally {
        await handle.close()
      }
    } catch (err) {
      deadline.abort()
      signal.throwIfAborted()
      if ((err as NodeJS.ErrnoException).code === 'ENOSPC')
        throw Error('Free up disk space to resume the download.')
      throw Error('Download interrupted. Check your connection and resume.')
    } finally {
      clearTimeout(clock!)
    }
  }
  emit('checking', 0)
  if (!(await verifyModel(temp, model, signal, (size) => emit('checking', size)))) {
    await rm(temp, { force: true })
    throw Error('The download failed verification. Download the model again.')
  }
  signal.throwIfAborted()
  await rename(temp, file)
  checked.delete(temp)
  damaged.delete(temp)
  damaged.delete(file)
  const saved = await info(file)
  if (!saved) throw Error('Couldn’t save this model. Try again.')
  checked.set(file, saved.stamp)
}
