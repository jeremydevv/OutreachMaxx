// One private pipe in each direction. Host-only calls, replies, and UI events
// have distinct envelopes so a renderer cannot invoke OS services directly.
export type HostRequest =
  { action: 'external'; url: string } | { action: 'documents'; kind: 'materials' | 'attachments' }

export type HostResponse = { filePaths?: string[]; error?: string }

let sequence = 0
const replies = new Map<number, (reply: HostResponse) => void>()

export function send(frame: object): void {
  process.stdout.write(JSON.stringify(frame) + '\n')
}

export function replyToHost(id: number, result: HostResponse): void {
  const resolve = replies.get(id)
  if (!resolve) return
  replies.delete(id)
  resolve(result)
}

export async function native(request: HostRequest): Promise<HostResponse> {
  if (replies.size >= 8) throw Error('Finish the open dialog or connection first.')
  const id = ++sequence
  const result = await new Promise<HostResponse>((resolve) => {
    replies.set(id, resolve)
    send({ host: id, ...request })
  })
  if (result.error) throw Error(result.error)
  return result
}
