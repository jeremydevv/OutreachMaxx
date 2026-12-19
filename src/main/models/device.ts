import { existsSync } from 'node:fs'
import { systemVersion, resourcesPath, app } from '../platform'
import { join } from 'node:path'
import { cpus } from 'node:os'
import { modelMemoryGiB } from './budget'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { recommend } from './recommend'
import { compactWriter } from '../model-support'
import { LocalEngine } from './engine'
import { install, forget, freeDisk, modelFor, models, onDisk } from './storage'
import type { DeviceModels, ModelTransfer } from '../../preload/spaces'
import type { DraftInput } from '../draft-contract'
import { emailSchema } from '../draft-contract'

const exec = promisify(execFile)
const chip = cpus()[0]?.model || 'This device'
const root = (): string => join(app.getPath('userData'), 'Models')
const binary = (): string =>
  app.isPackaged
    ? join(resourcesPath(), 'inference', 'llama-server')
    : join(
        app.getAppPath(),
        '.runtime',
        'inference',
        process.platform === 'linux' ? 'linux-x64' : 'mac-arm64',
        'llama-server'
      )
let runtime: LocalEngine | undefined
let transfer: ModelTransfer | undefined
let lastEvent = 0
const listeners = new Set<(progress: ModelTransfer | undefined, loaded?: string) => void>()
export function onModelState(
  listener: (progress: ModelTransfer | undefined, loaded?: string) => void
): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
function publish(progress?: ModelTransfer): void {
  const prior = transfer
  transfer = progress
  if (
    progress &&
    prior?.phase === progress.phase &&
    performance.now() - lastEvent < 180 &&
    progress.bytes !== progress.total
  )
    return
  lastEvent = performance.now()
  for (const listener of listeners) listener(progress, runtime?.loaded)
}
export function unloadModel(): void {
  runtime?.stop()
}
function engine(): LocalEngine {
  return (runtime ??= new LocalEngine(binary(), root(), () => publish(transfer)))
}
function supported(): boolean {
  if (process.platform === 'linux') return process.arch === 'x64' && existsSync(binary())
  if (process.platform !== 'darwin' || process.arch !== 'arm64') return false
  const [major, minor] = systemVersion().split('.').map(Number)
  return (major > 13 || (major === 13 && minor >= 3)) && existsSync(binary())
}

export async function deviceModels(): Promise<DeviceModels> {
  const memory = modelMemoryGiB()
  const base = { chip, ram: memory, supported: supported(), loaded: runtime?.loaded, transfer }
  if (!base.supported) return { ...base, models: [], free: 0 }
  try {
    const free = await freeDisk(root())
    const catalog = await Promise.all(
      models.map(async (model) => {
        const { name, id, ram, bytes } = model
        return {
          name,
          id,
          ram,
          bytes,
          compact: compactWriter(id),
          ...(await onDisk(root(), model))
        }
      })
    )
    const recommended = recommend(memory, free, catalog)
    return { ...base, free, models: catalog, recommended }
  } catch {
    // Broken model storage must not lock a user out of mail or manual drafting.
    return { ...base, supported: false, models: [], free: 0 }
  }
}

async function fit(id: string): Promise<void> {
  if (!supported()) throw Error('A local model runtime is unavailable for this device.')
  const model = modelFor(id)
  const memory = modelMemoryGiB()
  if (memory < model.ram) throw Error('Choose a model for ' + memory + ' GB of memory or less.')
  if (runtime?.loaded === id || process.platform !== 'darwin') return
  // macOS counts reclaimable pages as occupied. Check system memory pressure
  // instead of rejecting a capable device based on its inactive file cache.
  const level = await exec('/usr/bin/memory_pressure', ['-Q'], {
    timeout: 2500,
    env: { LANG: 'C' }
  }).catch(() => undefined)
  const pct = level?.stdout.match(/free percentage:\s*(\d+)%/)
  if (pct && Number(pct[1]) < 12)
    throw Error('Your device is low on memory. Close other apps or choose a smaller model.')
}

export async function activateModel(
  id: string,
  signal: AbortSignal,
  download: boolean
): Promise<void> {
  const model = modelFor(id)
  if (runtime?.busy || transfer) throw Error('Finish the current model task first.')
  if (!supported() || model.ram > modelMemoryGiB())
    throw Error('This model needs ' + model.ram + ' GB of memory.')
  try {
    await install(root(), model, signal, publish, download)
    signal.throwIfAborted()
    publish({ id, phase: 'loading', bytes: model.bytes, total: model.bytes })
    await fit(id)
    await engine().run(model, signal)
  } finally {
    publish()
  }
}

export async function removeModel(id: string): Promise<void> {
  const model = modelFor(id)
  if (runtime?.busy || transfer) throw Error('Pause the current model task first.')
  if (runtime?.loaded === id) unloadModel()
  await forget(root(), model)
}

export async function localDraft(
  id: string,
  input: DraftInput,
  signal: AbortSignal
): Promise<string> {
  await fit(id)
  const model = modelFor(id)
  const saved = await onDisk(root(), model)
  if (!saved.installed)
    throw Error('Download ' + model.name + ' in Settings or choose another model.')
  return engine().run(model, signal, { ...input, schema: input.schema ?? emailSchema })
}
