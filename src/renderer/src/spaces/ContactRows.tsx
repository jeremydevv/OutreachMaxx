import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual'
import type { Contact } from './model'

// Use the existing scroll owner, including its sticky headers, when a search
// grows. The controls above the list still operate on the full filtered set.
export function ContactRows({
  items,
  compact,
  children
}: {
  items: Contact[]
  compact: boolean
  children: (item: Contact) => ReactNode
}): React.JSX.Element {
  const list = useRef<HTMLDivElement>(null)
  const pinned = useRef('')
  const [margin, setMargin] = useState(0)
  const large = items.length > 120
  const keyAt = useCallback((index: number) => items[index].id, [items])
  // eslint-disable-next-line react-hooks/incompatible-library -- Read the current virtual range on every render.
  const rows = useVirtualizer<HTMLElement, HTMLDivElement>({
    enabled: large,
    count: items.length,
    getScrollElement: () => list.current?.closest<HTMLElement>('.ox-screen') ?? null,
    initialRect: { height: window.innerHeight, width: window.innerWidth },
    getItemKey: keyAt,
    // Compact rows have fractional text line boxes. Rounding each height
    // moves later baselines even when the container starts at the right pixel.
    // Estimate the compact two-line row in the same 1/64 CSS-pixel units
    // as the text layout so thousands of unseen rows don't skew the scroll bar.
    estimateSize: () => (compact ? Math.round(58.6 * 64) / 64 : 76),
    useAnimationFrameWithResizeObserver: true,
    measureElement(element, entry, instance) {
      if (entry)
        return entry.borderBoxSize?.[0]?.blockSize ?? element.getBoundingClientRect().height
      const key = keyAt(instance.indexFromElement(element))
      return instance.itemSizeCache.get(key) ?? element.getBoundingClientRect().height
    },
    scrollMargin: margin,
    overscan: 10,
    rangeExtractor(range) {
      const indexes = defaultRangeExtractor(range)
      // Scrolling with the keyboard or trackpad must not unmount the focused
      // checkbox. Keep both adjacent rows available for Tab and Shift+Tab.
      const element = document.activeElement
      const key =
        (list.current?.contains(element) &&
          element?.closest<HTMLElement>('[data-rowkey]')?.dataset.rowkey) ||
        pinned.current
      if (!key) return indexes
      const focused = items.findIndex((row) => row.id === key)
      if (focused < 0) return indexes
      for (let i = Math.max(0, focused - 1); i <= Math.min(focused + 1, items.length - 1); i++)
        if (!indexes.includes(i)) indexes.push(i)
      return indexes.sort((a, b) => a - b)
    }
  })

  useLayoutEffect(() => {
    if (!large) return
    const box = list.current!
    const scroller = box.closest<HTMLElement>('.ox-screen')
    if (!scroller) return
    const update = (): void => {
      const top =
        box.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
      setMargin(Math.round(top))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(scroller)
    if (box.parentElement) observer.observe(box.parentElement)
    return () => observer.disconnect()
  }, [large])

  useLayoutEffect(() => {
    if (large) rows.measure()
  }, [large, compact, rows])

  // Let the browser stack adjacent rows, including while a window is
  // resizing or a long field wraps. Only omitted ranges need a spacer.
  const render = (index: number, space?: number): React.JSX.Element => {
    const item = items[index]
    return (
      <div
        key={item.id}
        data-rowkey={item.id}
        data-index={index}
        ref={large ? rows.measureElement : undefined}
        style={space === undefined ? { display: 'contents' } : { marginTop: space }}
        role="listitem"
        aria-posinset={index + 1}
        aria-setsize={items.length}
        onFocusCapture={() => {
          pinned.current = item.id
        }}
      >
        {children(item)}
      </div>
    )
  }

  return (
    <div
      ref={list}
      style={
        large ? { height: rows.getTotalSize(), display: 'flow-root' } : { display: 'contents' }
      }
      role="list"
      aria-label="Contacts"
      onBlurCapture={(event) => {
        if (!list.current?.contains(event.relatedTarget as Node | null)) pinned.current = ''
      }}
    >
      {large
        ? rows
            .getVirtualItems()
            .map((row, i, range) => render(row.index, row.start - (range[i - 1]?.end ?? margin)))
        : items.map((_, index) => render(index))}
    </div>
  )
}
