import { useLayoutEffect, type RefObject } from 'react'

/** Both simple choice lists and multi-control menus share one edge-aware positioner.
 * The top layer keeps them outside clipped tables, scrolling sidebars and dialogs. */
export function placeMenu(
  anchor: HTMLElement,
  menu: HTMLElement,
  align: 'left' | 'right' = 'left'
): void {
  const rect = anchor.getBoundingClientRect()
  const gap = 7
  const edge = 10
  const before = rect.top - gap - edge
  const after = innerHeight - rect.bottom - gap - edge
  if (menu.hasAttribute('data-match-width'))
    menu.style.setProperty('--origin-width', rect.width + 'px')
  const height = menu.scrollHeight + 2
  const up = after < height && before > after
  // Keep the Apply button visible on short windows even when the menu must
  // partially cover its own trigger. A listbox can scroll independently.
  const space =
    menu.getAttribute('role') === 'listbox' ? (up ? before : after) : innerHeight - 2 * edge
  menu.style.setProperty('--available', Math.max(92, Math.floor(space)) + 'px')
  const y = up ? rect.top - menu.offsetHeight - gap : rect.bottom + gap
  const x = Math.max(
    edge,
    Math.min(
      align === 'right' ? rect.right - menu.offsetWidth : rect.left,
      innerWidth - menu.offsetWidth - edge
    )
  )
  menu.style.left = x + 'px'
  menu.style.top = Math.max(edge, Math.min(innerHeight - menu.offsetHeight - edge, y)) + 'px'
  menu.style.transformOrigin =
    Math.max(0, Math.min(rect.left + rect.width / 2 - x, menu.offsetWidth)) +
    'px ' +
    (up ? 'bottom' : 'top')
}

export function useMenuPosition(
  open: boolean,
  origin: RefObject<HTMLElement | null>,
  panel: RefObject<HTMLElement | null>,
  align: 'left' | 'right' = 'left'
): void {
  useLayoutEffect(() => {
    if (!open) return
    const anchor = origin.current!
    const menu = panel.current!
    function position(e?: Event): void {
      if (e?.target instanceof Node && menu.contains(e.target)) return
      const rect = anchor.getBoundingClientRect()
      if (rect.bottom < 0 || rect.top > innerHeight || !anchor.offsetWidth) {
        if (menu.matches(':popover-open')) menu.hidePopover()
      } else placeMenu(anchor, menu, align)
    }
    position()
    // Matching the trigger width can resize the observed menu itself. Run
    // the write after delivery so WebKit can finish its current layout pass.
    let reposition: number | undefined
    const observer = new ResizeObserver(() => {
      if (reposition !== undefined) return
      reposition = window.setTimeout(() => {
        reposition = undefined
        position()
      }, 0)
    })
    observer.observe(menu)
    observer.observe(anchor)
    window.addEventListener('resize', position)
    document.addEventListener('scroll', position, true)
    return () => {
      observer.disconnect()
      window.clearTimeout(reposition)
      window.removeEventListener('resize', position)
      document.removeEventListener('scroll', position, true)
    }
  }, [open, origin, panel, align])
}
