import { useDirectory, type Directory } from './catalog/directory'
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Glyph, type GlyphName } from './Glyph'
import { keyOf, terms, uniqueTerms } from './tokens'
import { useMenuPosition, placeMenu } from './flyout'
import { tagTone } from './model'

export interface Suggestion {
  value: string
  icon?: GlyphName
  note?: string
  aliases?: string
  rank?: number
  matched?: boolean
  preferred?: boolean
  kind?: string
  directory?: Directory
}
type Suggestions = readonly (string | Suggestion)[]
type Common = {
  label: string
  directory?: Directory
  suggestions?: Suggestions
  placeholder: string
  limit?: number
  initial?: boolean
}
interface TokenProps extends Common {
  values: string[]
  onChange: (values: string[]) => void
  /** A separate action on a saved tag, e.g. filter by this tag. */
  onFilter?: (value: string) => void
  onQuery?: (value: string) => void
  onSelect?: (item: Suggestion) => void
  onSubmit?: (next: string[]) => void
  prefix?: ReactNode
  perItem?: number
  style?: 'keywords' | 'tags' | 'field'
  invalid?: boolean
  inputRef?: React.RefObject<HTMLInputElement | null>
}

type PlainProps = Common & {
  value: string
  onChange: (v: string, suggestion?: Suggestion) => void
  required?: boolean
}
// Committing a multi-line chip on blur can recenter a dialog between pointerdown
// and pointerup. Hold the field height through the click so Save stays under the cursor.
function holdDuringClick(frame: HTMLElement | null, target: EventTarget | null): void {
  if (!frame || !(target instanceof HTMLElement) || !target.matches(':active')) return
  const controller = new AbortController()
  const options = { capture: true, signal: controller.signal }
  frame.style.height = frame.offsetHeight + 'px'
  frame.style.overflow = 'clip'
  function release(): void {
    controller.abort()
    requestAnimationFrame(() => {
      frame?.style.removeProperty('height')
      frame?.style.removeProperty('overflow')
    })
  }
  window.addEventListener('pointerup', release, options)
  window.addEventListener('pointercancel', release, options)
  window.addEventListener('blur', release, { signal: controller.signal })
}

// A single-line, free-form location or institution uses the same listbox and keyboard behavior.
export function SuggestInput(props: PlainProps): React.JSX.Element {
  return <TermEditor {...props} single />
}
export function TokenField(props: TokenProps): React.JSX.Element {
  return <TermEditor {...props} single={false} />
}
function TermEditor(
  props: (PlainProps & { single: true }) | (TokenProps & { single: false })
): React.JSX.Element {
  const { label, suggestions = [], placeholder, limit = 180, initial, single } = props
  const id = useId()
  const frame = useRef<HTMLDivElement>(null)
  const fallback = useRef<HTMLInputElement>(null)
  const input = (!single && props.inputRef) || fallback
  const menu = useRef<HTMLDivElement>(null)
  const [editing, setEditing] = useState(false)
  const [buffer, setBuffer] = useState('')
  const [notice, setNotice] = useState('')
  const [cursor, setCursor] = useState(-1)
  const [armed, setArmed] = useState(false)
  const query = single ? props.value : buffer
  const values = single ? [] : props.values
  const style = single ? 'single' : props.style || 'field'
  const tag = style === 'tags'
  const maxTerm = single ? limit : props.perItem || limit
  const known = values.map(keyOf)
  const entries = useDirectory(props.directory, query, editing)
  const universities = useDirectory(
    props.directory === 'school' ? 'institution' : undefined,
    query,
    editing
  )
  const choices = [
    ...suggestions.map<Suggestion>((s) => (typeof s === 'string' ? { value: s } : s)),
    ...entries,
    ...universities
  ]
  const key = keyOf(query)
  const seen = new Set<string>()
  function rank(s: Suggestion): number {
    const value = keyOf(s.value)
    if (!key || value === key) return 0
    return s.rank ?? (value.startsWith(key) ? 2 : 3)
  }
  const matches = choices
    .filter((s) => {
      const value = keyOf(s.value)
      if (!value || (!s.kind && known.includes(value))) return false
      if (!s.matched && !value.includes(key) && !s.aliases?.includes(key.replaceAll(' ', '')))
        return false
      const id = (s.kind ?? '') + ':' + value + (props.directory === 'school' ? ':' + s.note : '')
      if (seen.has(id)) return false
      seen.add(id)
      return true
    })
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, 6)
  const duplicate = !!key && known.includes(key)
  if (!single && key && !duplicate && !matches.some((m) => keyOf(m.value) === key)) {
    matches.push({ value: query.trim(), icon: 'plus', kind: 'free' })
  }
  // A typed phrase is still part of the field before it becomes a token.
  // Validate early so clicking Save or using a shortcut cannot lose the last item.
  function issue(next: string[], incoming: string[]): string {
    if (incoming.some((t) => t.length > maxTerm))
      return 'Use up to ' + maxTerm + ' characters per item.'
    if (next.join(', ').length > limit) return 'Use up to ' + limit + ' characters in this field.'
    return ''
  }
  const error =
    !single && query.trim() ? issue(uniqueTerms([...values, ...terms(query)]), terms(query)) : ''
  const invalid = !!error
  useLayoutEffect(() => {
    input.current?.setCustomValidity(error)
  }, [error, input])
  const open = editing && !invalid && (matches.length > 0 || duplicate)
  const active = open && cursor >= 0 ? Math.min(cursor, matches.length - 1) : -1
  useMenuPosition(open, frame, menu)
  useLayoutEffect(() => {
    const list = menu.current!
    if (open && !list.matches(':popover-open')) {
      list.showPopover()
      placeMenu(frame.current!, list)
    }
    if (!open && list.matches(':popover-open')) list.hidePopover()
    if (active >= 0)
      document.getElementById(id + '-' + active)?.scrollIntoView({ block: 'nearest' })
  }, [open, active, id, query])
  function update(next: string, suggestion?: Suggestion): void {
    setCursor(-1)
    setArmed(false)
    setNotice('')
    if (single) props.onChange(next, suggestion)
    else {
      setBuffer(next)
      props.onQuery?.(next)
    }
  }
  function add(text: string, suggestion?: Suggestion): string[] | undefined {
    if (single) {
      if (text.length > limit) {
        setNotice('Use up to ' + limit + ' characters.')
        return
      }
      update(text, suggestion)
      return []
    }
    const incoming = terms(text)
    const next = uniqueTerms([
      ...values,
      ...incoming.map(
        (v) => choices.find((c) => !c.kind && keyOf(c.value) === keyOf(v))?.value ?? v
      )
    ])
    if (issue(next, incoming)) {
      update(text)
      return undefined
    }
    update('')
    if (next.length !== values.length) {
      props.onChange(next)
      setNotice(
        next.length - values.length === 1
          ? next.at(-1) + ' added'
          : next.length - values.length + ' added'
      )
    } else if (incoming.length) setNotice('Already added')
    return next
  }
  function pick(item: Suggestion): void {
    if (!single && item.kind && item.kind !== 'free' && props.onSelect) {
      update('')
      props.onSelect(item)
    } else add(item.value, item)
    setEditing(false)
    input.current?.focus({ preventScroll: true })
  }
  function remove(term: string): void {
    if (single) return
    props.onChange(values.filter((v) => v !== term))
    setNotice(term + ' removed')
    setArmed(false)
    setEditing(false)
    input.current?.focus({ preventScroll: true })
  }
  function handleKey(e: React.KeyboardEvent<HTMLInputElement>): void {
    if (e.nativeEvent.isComposing) return
    const action = (): void => {
      e.preventDefault()
      e.stopPropagation()
    }
    if (!single && (e.metaKey || e.ctrlKey) && e.key === 'Enter' && props.onSubmit) {
      action()
      const next = add(query)
      setEditing(false)
      if (next) props.onSubmit(next)
      return
    }
    if (e.metaKey || e.ctrlKey) return
    if (e.key === 'Escape' && (open || armed || (!single && query))) {
      action()
      if (!single) update('')
      setEditing(false)
      setArmed(false)
      return
    }
    if (e.key === 'Backspace' && !single && !query && values.length) {
      action()
      if (e.repeat) return
      if (armed) remove(values[values.length - 1])
      else {
        setArmed(true)
        setEditing(false)
        setNotice('Press Backspace again to remove ' + values.at(-1))
      }
      return
    }
    setArmed(false)
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && matches.length) {
      action()
      setEditing(true)
      setCursor(
        active < 0
          ? e.key === 'ArrowDown'
            ? 0
            : matches.length - 1
          : (active + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length
      )
    } else if ((e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) && active >= 0) {
      if (e.key === 'Enter') action()
      pick(matches[active])
    } else if (single && open && e.key === 'Enter' && key) {
      // A unique school alias or program code can be committed from the
      // keyboard. Leave free text and ambiguous place names to the user.
      const exact = matches.filter((m) => keyOf(m.value) === key)
      const aliases = matches.filter((m) => m.rank === 1)
      const options = exact.length ? exact : aliases
      if (options.length === 1) {
        action()
        pick(options[0])
      }
    } else if (!single && [',', ';', 'Enter'].includes(e.key) && (query || e.key !== 'Enter')) {
      action()
      // Enter completes a unique prefix. A comma always keeps the literal phrase.
      const prefixes = matches.filter((s) => s.kind !== 'free' && keyOf(s.value).startsWith(key))
      const preferred = prefixes.filter((s) => s.preferred)
      const exact = matches.find((s) => s.kind !== 'free' && keyOf(s.value) === key)
      const byCode = matches.find((m) => m.aliases?.split(' ').includes(key.replaceAll(' ', '')))
      if (open && exact && e.key === 'Enter') pick(exact)
      else if (open && byCode && e.key === 'Enter') pick(byCode)
      else if (open && key.length >= 3 && preferred.length === 1 && e.key === 'Enter')
        pick(preferred[0])
      else if (open && !duplicate && key && e.key === 'Enter' && prefixes.length === 1)
        pick(prefixes[0])
      else {
        add(query)
        setEditing(false)
      }
    } else if (!single && !query && e.key === 'Enter' && props.onSubmit) {
      action()
      setEditing(false)
      props.onSubmit(values)
    }
  }
  return (
    <div className={'ox-token-editor is-' + style}>
      <div
        className="ox-token-frame"
        ref={frame}
        data-invalid={invalid || (!single && props.invalid) || undefined}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) {
            e.preventDefault()
            input.current?.focus()
            setEditing(true)
          }
        }}
      >
        {!single && props.prefix}
        {!single &&
          values.map((v, i) => (
            <span
              key={v}
              className="ox-token"
              data-tone={tag ? tagTone(v) : 'blue'}
              data-armed={armed && i === values.length - 1}
            >
              {props.onFilter ? (
                <button
                  type="button"
                  aria-label={'Filter by tag ' + v}
                  title={'Filter by ' + v}
                  onClick={() => props.onFilter?.(v)}
                >
                  {v}
                </button>
              ) : (
                <span>{v}</span>
              )}
              <button
                type="button"
                aria-label={'Remove ' + (tag ? 'tag ' : '') + v}
                title={'Remove ' + v}
                onClick={() => remove(v)}
              >
                <Glyph name="close" size={13} />
              </button>
            </span>
          ))}
        <input
          ref={input}
          role="combobox"
          aria-label={label}
          data-initial={initial ? '' : undefined}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={id}
          aria-invalid={invalid || (!single && props.invalid) || undefined}
          aria-activedescendant={active >= 0 ? id + '-' + active : undefined}
          aria-describedby={id + '-notice'}
          required={single && props.required}
          autoComplete="off"
          value={query}
          maxLength={single ? limit : undefined}
          onInvalid={(e) => {
            if (invalid) {
              e.preventDefault()
              e.currentTarget.focus()
            }
          }}
          placeholder={values.length && style === 'field' ? 'Add another…' : placeholder}
          onFocus={() => setArmed(false)}
          onClick={() => {
            setEditing(true)
            setArmed(false)
          }}
          onBlur={(e) => {
            if (!single && query) {
              holdDuringClick(frame.current, e.relatedTarget)
              add(query)
            }
            setEditing(false)
            setArmed(false)
            setCursor(-1)
          }}
          onPaste={(e) => {
            if (single) return
            const paste = e.clipboardData.getData('text')
            if (!/[,;\n\r\t]/.test(paste)) return
            e.preventDefault()
            const { selectionStart, selectionEnd } = e.currentTarget
            add(
              query.slice(0, selectionStart ?? 0) +
                paste +
                query.slice(selectionEnd ?? query.length)
            )
            setEditing(false)
          }}
          onChange={(e) => {
            const next = e.target.value
            if (!single && /[,;]/.test(next)) {
              add(next)
              setEditing(false)
            } else {
              update(next)
              setEditing(true)
            }
          }}
          onKeyDown={handleKey}
        />
      </div>
      <span id={id + '-notice'} className={invalid ? 'ox-field-error' : 'ox-sr'} role="status">
        {error || notice}
      </span>
      <div
        ref={menu}
        popover="auto"
        id={id}
        role="listbox"
        aria-label={label + ' suggestions'}
        className="ox-popup ox-choices ox-suggestions"
        data-match-width=""
        onToggle={(e) => {
          if (!e.currentTarget.matches(':popover-open')) setEditing(false)
        }}
        onPointerDown={(e) => e.preventDefault()}
      >
        {duplicate && <div className="ox-choice-group">Already added</div>}
        {matches.map((item, i) => (
          <div
            key={(item.kind ?? '') + item.value + (item.note || '')}
            role="option"
            id={id + '-' + i}
            aria-selected={active === i}
            data-highlight={active === i}
            onPointerMove={(e) => {
              if ((e.movementX || e.movementY) && cursor !== i) setCursor(i)
            }}
            onClick={() => pick(item)}
          >
            <Glyph name={item.icon || (tag ? 'tag' : single ? 'search' : 'plus')} size={16} />
            <span>{item.kind === 'free' ? 'Add “' + item.value + '”' : item.value}</span>
            {item.note ? (
              <small>{item.note}</small>
            ) : (
              active === i && <Glyph name="return" size={15} />
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
