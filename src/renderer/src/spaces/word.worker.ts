import mammoth from 'mammoth/mammoth.browser.min.js'
const scope = self as unknown as {
  onmessage: (event: MessageEvent<ArrayBuffer>) => void
  postMessage: (text: string | null) => void
}
scope.onmessage = async ({ data }) => {
  try {
    const { value } = await mammoth.extractRawText({ arrayBuffer: data })
    scope.postMessage(value.slice(0, 60001))
  } catch {
    scope.postMessage(null)
  }
}
