// Linked only by the WKWebView harness. Accessible names use the same rules
// as the corresponding Playwright test, including live labels and dialogs.
import { within, fireEvent } from '@testing-library/dom'
import userEvent from '@testing-library/user-event'

// Match the Electron test's reduced-motion preference. Hidden WebKit pauses
// native animation clocks, including the backdrop of a modal.
const media = window.matchMedia.bind(window)
window.matchMedia = (query) =>
  query === '(prefers-reduced-motion: reduce)' ? media('(min-width:0px)') : media(query)
const user = userEvent.setup({ delay: null })
const visible = (el) => {
  if (!el?.isConnected || !el.getClientRects().length) return false
  const style = getComputedStyle(el)
  return style.display !== 'none' && style.visibility !== 'hidden'
}
function lookup(path) {
  let nodes = [document.body]
  for (let { kind, query, options } of path) {
    if (kind === 'first') {
      nodes = nodes.slice(0, 1)
      continue
    }
    if (kind === 'last') {
      nodes = nodes.slice(-1)
      continue
    }
    if (kind === 'filter') {
      nodes = nodes.filter((n) => n.innerText.includes(query))
      continue
    }
    nodes = nodes.flatMap((parent) => {
      if (kind === 'css')
        return query === 'body' ? [document.body] : [...parent.querySelectorAll(query)]
      const root = within(parent)
      if (kind === 'text') return root.queryAllByText(query, options)
      if (kind === 'role') return root.queryAllByRole(query, options)
      if (kind === 'label') return root.queryAllByLabelText(query, options)
      throw Error('Unknown test selector ' + kind)
    })
  }
  return [...new Set(nodes)]
}

window.operate = async ({ path, method, value }) => {
  const until = Date.now() + 5200
  const label = path.map((q) => q.kind + ' ' + String(q.options?.name || q.query || '')).join(' / ')
  while (Date.now() < until) {
    const nodes = lookup(path)
    if (method === 'count') return nodes.length
    const node = nodes[0]
    const shown = visible(node)
    if (method === 'waitFor' && value?.state === 'hidden') {
      if (!shown) return true
    } else if (node && (shown || method === 'setInputFiles' || method === 'isChecked')) {
      if (method === 'waitFor') return true
      if (method === 'inputValue') return node.value
      if (method === 'getAttribute') return node.getAttribute(value)
      if (method === 'innerText') return node.innerText
      if (method === 'isChecked') return node.checked
      const disabled = node.matches(':disabled,[aria-disabled="true"]')
      if (method === 'isDisabled') return disabled
      if (!disabled) {
        if (method === 'click' || method === 'check' || method === 'uncheck') {
          if (method === 'click' || node.checked !== (method === 'check')) {
            node.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
            await user.click(node)
          }
        } else if (method === 'fill') {
          node.scrollIntoViewIfNeeded(true)
          node.focus()
          fireEvent.input(node, { target: { value } })
        } else if (method === 'press') {
          node.focus()
          await user.keyboard('{' + value + '}')
        } else if (method === 'setInputFiles') {
          const file = new File([Uint8Array.from(value.buffer.data)], value.name, {
            type: value.mimeType
          })
          const transfer = new DataTransfer()
          transfer.items.add(file)
          node.files = transfer.files
          fireEvent.change(node)
        } else throw Error('Unsupported desktop test action ' + method)
        await new Promise((r) => setTimeout(r, 12))
        return true
      }
    }
    await new Promise((r) => setTimeout(r, 35))
  }
  throw Error('Timed out trying to ' + method + ' on ' + label)
}

const style = document.createElement('style')
style.textContent =
  '*,*::before,*::after,*::backdrop{animation:none!important;transition:none!important;caret-color:transparent!important}'
document.head.appendChild(style)
