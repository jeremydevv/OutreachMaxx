import type { RouterPrice, DeviceModel, DeviceModels, ProviderInfo } from '../../../preload/spaces'
export function sizeOf(bytes: number): string {
  return bytes < 1e9 ? Math.ceil(bytes / 1e6) + ' MB' : (bytes / 1e9).toFixed(1) + ' GB'
}
export function limited(model: DeviceModel): boolean {
  return model.compact
}
export function modelName(ai: ProviderInfo): string {
  const selected = ai.selected
  if (!selected) return 'Manual drafting'
  if (selected.provider === 'local')
    return ai.device.models.find((m) => m.id === selected.model)?.name ?? 'Local model'
  if (selected.provider === 'apple') return 'Apple Intelligence'
  return selected.route?.label ?? selected.model
}

// Preserve a stable menu across switches. Keep the suggested writer first,
// then the full and short formats, then models that cannot run on this device.
export function orderedModels(device: DeviceModels): DeviceModel[] {
  const group = (model: DeviceModel): number =>
    model.ram > device.ram ? 3 : model.id === device.recommended ? 0 : limited(model) ? 2 : 1
  return device.models
    .slice()
    .sort((left, right) => group(left) - group(right) || left.bytes - right.bytes)
}

export function usd(value: number): string {
  return value.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 10
  })
}
export function rates(price: RouterPrice): string {
  return usd(price.input) + ' in / ' + usd(price.output) + ' out per 1M tokens'
}
