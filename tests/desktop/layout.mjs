// Runs in either engine on synthetic screens. Keep positions and line lengths,
// never input values, document content or usernames.
export function layout() {
  const items = []
  const scroll = []
  function visible(el, rect) {
    let left = Math.max(0, rect.left),
      right = Math.min(innerWidth, rect.right)
    let top = Math.max(0, rect.top),
      bottom = Math.min(innerHeight, rect.bottom)
    for (let parent = el; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent)
      if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0)
        return false
      if (parent !== el && (style.overflowX !== 'visible' || style.overflowY !== 'visible')) {
        const clip = parent.getBoundingClientRect()
        if (style.overflowX !== 'visible') {
          left = Math.max(left, clip.left)
          right = Math.min(right, clip.right)
        }
        if (style.overflowY !== 'visible') {
          top = Math.max(top, clip.top)
          bottom = Math.min(bottom, clip.bottom)
        }
      }
      if (parent.matches(':modal,:popover-open')) break
    }
    return right > left && bottom > top
  }
  for (const el of document.querySelectorAll('*')) {
    if (
      el.scrollTop ||
      el.scrollWidth > el.clientWidth + 1 ||
      el.scrollHeight > el.clientHeight + 1
    ) {
      if (el instanceof HTMLElement && visible(el, el.getBoundingClientRect()))
        scroll.push({
          tag: el.tagName,
          cls: el.className,
          top: el.scrollTop,
          height: el.scrollHeight,
          viewport: el.clientHeight,
          bar: el.offsetWidth - el.clientWidth
        })
    }
  }
  for (const el of document.querySelectorAll(
    'main,aside,header,nav,section,h1,h2,h3,p,button,dialog,[role=dialog],input,textarea,select,label,.ox-brand,.ox-setup-preview-content'
  )) {
    const rect = el.getBoundingClientRect()
    const { x, y, width, height } = rect
    if (!width || !height || !visible(el, rect)) continue
    const style = getComputedStyle(el)
    const lines = []
    for (const n of el.childNodes)
      if (n.nodeType === Node.TEXT_NODE && n.data.trim()) {
        const range = document.createRange()
        range.selectNodeContents(n)
        for (const part of range.getClientRects()) {
          if (!part.width) continue
          const last = lines.at(-1)
          if (last && Math.abs(part.y - last[1]) < 1 && Math.abs(last[0] + last[2] - part.x) < 1)
            last[2] = part.right - last[0]
          else lines.push([part.x, part.y, part.width, part.height])
        }
      }
    items.push({
      tag: el.tagName,
      cls: el.className,
      box: [x, y, width, height],
      font: [
        style.fontFamily,
        style.fontSize,
        style.fontWeight,
        style.lineHeight,
        style.letterSpacing
      ],
      lines,
      overflow: [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight]
    })
  }
  return {
    size: [innerWidth, innerHeight, devicePixelRatio],
    theme: document.querySelector('.spaces-app')?.dataset.theme,
    scroll,
    items
  }
}

// Run inside the native Windows renderer. Check the webview coordinates
// because system captions and the application toolbar share the top edge.
export function captionProblem() {
  const bar = document.querySelector('.desktop-window-buttons')
  if (!bar?.querySelector('button[aria-label="Close window"]')) return 'missing Close window'
  const box = bar.getBoundingClientRect()
  if (document.documentElement.hasAttribute('data-native-fullscreen'))
    return box.width === 0 ? null : 'visible in fullscreen'
  if (
    box.width !== 138 ||
    box.height !== 40 ||
    box.top !== 0 ||
    Math.abs(innerWidth - box.right) > 1
  )
    return 'unexpected caption placement'
  if (document.querySelector('dialog:modal')) return null
  const controls = '.app-shell :is(input, button, select, textarea, a, [role=button])'
  for (const el of document.querySelectorAll(controls)) {
    if (el.closest('[inert]')) continue
    const rect = el.getBoundingClientRect()
    const x = Math.max(box.left, rect.left),
      right = Math.min(box.right, rect.right)
    const y = Math.max(box.top, rect.top),
      bottom = Math.min(box.bottom, rect.bottom)
    if (right - x <= 1 || bottom - y <= 1) continue
    if (document.elementsFromPoint((x + right) / 2, (y + bottom) / 2).includes(el))
      return 'overlapping ' + el.tagName
  }
  return null
}
