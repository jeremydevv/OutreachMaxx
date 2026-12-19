import { availableParallelism, totalmem } from 'node:os'

// A job or container can have a smaller memory ceiling than the machine.
// Node reports zero if the OS supplies no limit. Check again before loading
// because a download may outlive the allocation it started with.
export function modelMemoryGiB(physical = totalmem(), limit = process.constrainedMemory()): number {
  const bytes = limit > 0 ? Math.min(physical, limit) : physical
  return Math.floor(bytes / 1024 ** 3)
}

// Preserve the existing four-thread budget on larger systems. An affinity
// mask or a small VM may only allow one or two CPU workers.
export function modelThreads(available = availableParallelism()): number {
  return Math.max(1, Math.min(4, available))
}
