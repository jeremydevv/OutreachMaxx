import { useState } from 'react'
import type { Criteria } from './model'
import { Glyph } from './Glyph'
import { Popup, SearchInput } from './UI'
import { designs, suggestIcon, matchingIcons, type IconLabel } from './spaceIcons'

export function SpaceGlyph({ space }: { space: Criteria }): React.JSX.Element {
  const label = space.icon && Object.hasOwn(designs, space.icon) ? space.icon : suggestIcon(space)
  const Mark = designs[label][0]
  return (
    <span className="ox-space-glyph" data-goal={space.goal} data-icon={label} aria-hidden="true">
      <Mark weight="duotone" size={20} />
    </span>
  )
}

export function SpaceIconPicker({
  value,
  change
}: {
  value: Criteria
  change: (label?: IconLabel) => void
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const auto = suggestIcon(value)
  const Suggestion = designs[auto][0]
  const found = matchingIcons(query)
  return (
    <Popup
      label={'Space icon, ' + (value.icon || 'Automatic · ' + auto)}
      buttonClass="ox-icon-pick"
      className="ox-icon-library"
      title="Change Space icon"
      onDismiss={() => setQuery('')}
      trigger={
        <>
          <SpaceGlyph space={value} />
          <Glyph name="choice" size={13} />
        </>
      }
    >
      {(close) => (
        <>
          <SearchInput
            label="Search icons"
            value={query}
            onChange={setQuery}
            data-initial=""
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === 'ArrowDown') {
                e.preventDefault()
                const first = e.currentTarget
                  .closest('.ox-icon-library')
                  ?.querySelector<HTMLButtonElement>('.ox-icon-grid button')
                if (e.key === 'Enter' && query.trim()) first?.click()
                else first?.focus()
              }
            }}
          />
          <button
            type="button"
            className="ox-icon-auto"
            aria-pressed={!value.icon}
            onClick={() => {
              change()
              close()
            }}
          >
            <Suggestion weight="duotone" size={22} />
            <span>
              Automatic <small>{auto}</small>
            </span>
            {!value.icon && <Glyph name="check" size={16} />}
          </button>
          <div
            className="ox-icon-grid"
            onKeyDown={(e) => {
              const delta = (
                { ArrowRight: 1, ArrowLeft: -1, ArrowUp: -7, ArrowDown: 7 } as Record<
                  string,
                  number
                >
              )[e.key]
              if (!delta || !(e.target instanceof HTMLButtonElement)) return
              e.stopPropagation()
              e.preventDefault()
              const buttons = [...e.currentTarget.querySelectorAll('button')]
              const next = buttons.indexOf(e.target) + delta
              if (next < 0)
                e.currentTarget.closest('.ox-icon-library')?.querySelector('input')?.focus()
              else buttons[Math.min(next, buttons.length - 1)]?.focus()
            }}
          >
            {found.map((label) => {
              const Mark = designs[label][0]
              return (
                <button
                  key={label}
                  type="button"
                  aria-label={label}
                  title={label}
                  aria-pressed={value.icon === label}
                  onClick={() => {
                    change(label)
                    close()
                  }}
                >
                  <Mark weight="duotone" size={23} />
                </button>
              )
            })}
            {!found.length && <small>No matching icons</small>}
          </div>
        </>
      )}
    </Popup>
  )
}
