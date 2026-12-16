import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Glyph, type GlyphName } from './Glyph'
import { useMenuPosition, placeMenu } from './flyout'
import './controls.css'

type Option = {
  value: string
  label: string
  group?: string
  icon?: GlyphName
  detail?: string
  disabled?: boolean
}
export function Choice({
  label,
  value,
  onChange,
  options,
  icon,
  disabled,
  initial,
  summary,
  align,
  className = ''
}: {
  label: string
  value: string
  options: readonly (string | Option)[]
  onChange: (value: string) => void
  icon?: GlyphName
  disabled?: boolean
  initial?: boolean
  summary?: ReactNode
  align?: 'left' | 'right'
  className?: string
}): React.JSX.Element {
  const id = useId()
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const typed = useRef({ text: '', at: 0 })
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(-1)
  const items = options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o))
  const current = items.find((o) => o.value === value)
  const choices = items.flatMap((item, i) => (item.disabled ? [] : [i]))
  const active = open && items[index] && !items[index].disabled ? index : -1
  useMenuPosition(open, button, menu, align)
  useLayoutEffect(() => {
    if (active >= 0)
      document.getElementById(id + '-' + active)?.scrollIntoView({ block: 'nearest' })
  }, [active, id])

  function show(next = items.findIndex((o) => o.value === value && !o.disabled)): void {
    const pop = menu.current!
    if (!pop.matches(':popover-open')) {
      pop.showPopover()
      placeMenu(button.current!, pop, align)
    }
    setIndex(next >= 0 ? next : (choices[0] ?? -1))
    setOpen(true)
  }
  function close(): void {
    if (menu.current?.matches(':popover-open')) menu.current.hidePopover()
    typed.current.text = ''
    setOpen(false)
  }
  function choose(i: number): void {
    const item = items[i]
    if (item && !item.disabled) {
      close()
      if (item.value !== value) onChange(item.value)
      button.current?.focus({ preventScroll: true })
    }
  }
  function keyDown(e: React.KeyboardEvent<HTMLButtonElement>): void {
    if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey) return
    const key = e.key
    const arrows = key === 'ArrowDown' || key === 'ArrowUp'
    if (key === 'Tab') {
      close()
      return
    }
    if (key === 'Escape' && !open) return
    if (!arrows && !['Enter', 'Escape', ' ', 'Home', 'End'].includes(key) && key.length !== 1)
      return
    e.stopPropagation()
    e.preventDefault()
    if (key === 'Escape') close()
    else if (key === 'Enter' || key === ' ') {
      if (open) choose(active)
      else show()
    } else if (key === 'Home' || key === 'End') show(key === 'Home' ? choices[0] : choices.at(-1))
    else if (arrows) {
      if (!open) show()
      else {
        const delta = key === 'ArrowDown' ? 1 : -1
        setIndex(choices[(choices.indexOf(active) + delta + choices.length) % choices.length] ?? -1)
      }
    } else {
      const now = performance.now()
      const query = ((now - typed.current.at > 720 ? '' : typed.current.text) + key).toLowerCase()
      typed.current = { text: query, at: now }
      const match = choices.find((i) => items[i].label.toLowerCase().startsWith(query))
      if (match !== undefined) show(match)
    }
  }
  return (
    <>
      <button
        type="button"
        role="combobox"
        aria-label={label}
        aria-controls={id}
        data-initial={initial ? '' : undefined}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-activedescendant={active >= 0 ? id + '-' + active : undefined}
        className={'ox-choice ' + className}
        disabled={disabled || !choices.length}
        ref={button}
        popoverTarget={id}
        onClick={(e) => {
          e.preventDefault()
          if (open) close()
          else show()
        }}
        onKeyDown={keyDown}
        onBlur={close}
      >
        {icon && <Glyph name={icon} size={16} />}
        {summary || <span title={current?.label}>{current?.label ?? value}</span>}
        <Glyph name="choice" size={16} />
      </button>
      <div
        ref={menu}
        className="ox-popup ox-choices"
        id={id}
        role="listbox"
        aria-label={label}
        data-match-width=""
        popover="auto"
        onPointerDown={(e) => e.preventDefault()}
        onToggle={(e) => {
          if (!e.currentTarget.matches(':popover-open')) setOpen(false)
        }}
      >
        {items.map((item, i) => (
          <div role="presentation" key={item.value}>
            {item.group && item.group !== items[i - 1]?.group && (
              <div className="ox-choice-group">{item.group}</div>
            )}
            <div
              role="option"
              id={id + '-' + i}
              data-highlight={i === active}
              aria-selected={item.value === value}
              aria-disabled={item.disabled || undefined}
              onPointerMove={(e) => {
                if ((e.movementX || e.movementY) && !item.disabled && active !== i) setIndex(i)
              }}
              onClick={() => choose(i)}
            >
              {item.icon && <Glyph name={item.icon} size={17} />}
              <span>
                {item.label}
                {item.detail && <small>{item.detail}</small>}
              </span>
              {item.value === value && <Glyph name="check" size={17} />}
            </div>
          </div>
        ))}
      </div>
    </>
  )
}

/** Keep the editor mounted so a collapsed section retains its unsaved fields. */
export function Disclosure({
  title,
  detail,
  icon,
  children,
  className = '',
  initial = false
}: {
  title: string
  detail?: string
  icon: GlyphName
  children: ReactNode
  className?: string
  initial?: boolean
}): React.JSX.Element {
  const [expanded, setExpanded] = useState(initial)
  const id = useId()
  return (
    <div className={'ox-disclosure ' + className} data-open={expanded}>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded(!expanded)}
      >
        <span className="ox-disclosure-mark">
          <Glyph name={icon} size={19} />
        </span>
        <span>
          <strong>{title}</strong>
          {detail && <small title={detail}>{detail}</small>}
        </span>
        <span aria-hidden="true" className="ox-expand-mark" />
      </button>
      <div
        className="ox-fold"
        id={id}
        inert={!expanded}
        onInvalidCapture={(event) => {
          if (expanded || !(event.target instanceof HTMLElement)) return
          const field = event.target
          setExpanded(true)
          requestAnimationFrame(() => field.focus())
        }}
      >
        <div>
          <div className="ox-fold-content">{children}</div>
        </div>
      </div>
    </div>
  )
}
