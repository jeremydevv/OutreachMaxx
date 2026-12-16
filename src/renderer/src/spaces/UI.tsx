import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { placeMenu, useMenuPosition } from './flyout'
import { Button } from '../design-system/components/Button'
import { Glyph, type GlyphName } from './Glyph'
import { initials, needsReply, tagTone, type Contact, type Stage } from './model'
import lightMark from '../../../../branding/icon-light.png'

export function Brand(): React.JSX.Element {
  return (
    <div className="ox-brand">
      <img alt="" src={lightMark} />
      <span>
        Outreach<em>Maxx</em>
      </span>
    </div>
  )
}
export function Action({
  icon,
  tail,
  kind = 'secondary',
  children,
  className = '',
  ...rest
}: Omit<React.ComponentProps<typeof Button>, 'buttonStyle' | 'children'> & {
  icon?: GlyphName
  tail?: GlyphName
  kind?: React.ComponentProps<typeof Button>['buttonStyle']
  children: ReactNode
}): React.JSX.Element {
  return (
    <Button {...rest} className={'ox-action ' + className} buttonStyle={kind}>
      {icon && <Glyph name={icon} size={17} />}
      {children}
      {tail && <Glyph name={tail} size={17} />}
    </Button>
  )
}
export function Control({
  label,
  icon,
  size = 18,
  ...props
}: {
  label: string
  icon: GlyphName
  size?: number
} & React.ComponentPropsWithRef<'button'>): React.JSX.Element {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      {...props}
      className={'ox-control ' + (props.className ?? '')}
    >
      <Glyph name={icon} size={size} />
    </button>
  )
}
export function Avatar({
  name,
  photo,
  large = false
}: {
  name: string
  photo?: string
  large?: boolean
}): React.JSX.Element {
  return (
    <span
      aria-hidden="true"
      className={'ox-avatar' + (large ? ' is-large' : '')}
      data-tone={(name.charCodeAt(0) + name.length) % 5}
    >
      {photo?.startsWith('data:image/jpeg;base64,') ? (
        <img src={photo} width="100%" height="100%" alt="" />
      ) : (
        initials(name)
      )}
    </span>
  )
}
export function Badge({
  children,
  tone = 'gray',
  dot = false
}: {
  children: ReactNode
  tone?: string
  dot?: boolean
}): React.JSX.Element {
  return (
    <span className="ox-badge" data-tone={tone}>
      {dot && <i />}
      {children}
    </span>
  )
}
export function StageBadge({ stage }: { stage: Stage }): React.JSX.Element {
  return (
    <Badge
      dot
      tone={
        stage === 'Accepted'
          ? 'green'
          : stage === 'Declined'
            ? 'red'
            : stage === 'Pending'
              ? 'amber'
              : stage === 'Archived'
                ? 'gray'
                : 'blue'
      }
    >
      {stage}
    </Badge>
  )
}
// A reply is an action. It can remain outstanding after an interview invitation or an offer.
export function ReplyStatus({
  person,
  mailbox = false
}: {
  person: Contact
  mailbox?: boolean
}): React.JSX.Element {
  if (person.pendingDecision) return <Badge tone="purple">Open decision</Badge>
  const action = needsReply(person)
  const outcome = person.stage === 'Accepted' || person.stage === 'Declined'
  const label =
    person.tags.find((t) => t.toLowerCase() === 'interview') ??
    (mailbox && !outcome ? person.tags[0] : undefined)
  return (
    <>
      {outcome && person.stage ? (
        <StageBadge stage={person.stage} />
      ) : label ? (
        <Badge tone={tagTone(label)}>{label}</Badge>
      ) : (
        !action &&
        (mailbox && person.stage ? <StageBadge stage={person.stage} /> : <Badge>Replied</Badge>)
      )}
      {action && (
        <span className="ox-reply-due">
          <Glyph name="reply" size={15} /> Needs reply
        </span>
      )}
    </>
  )
}
export function Empty({
  title,
  detail,
  icon = 'inbox',
  children
}: {
  title: string
  detail?: string
  icon?: GlyphName
  children?: ReactNode
}): React.JSX.Element {
  return (
    <div className="ox-empty">
      <Glyph name={icon} size={30} />
      <h2>{title}</h2>
      {detail && <p>{detail}</p>}
      {children}
    </div>
  )
}
export function SearchInput({
  label,
  value,
  onChange,
  placeholder = label,
  ...rest
}: { label: string; value: string; onChange: (value: string) => void; placeholder?: string } & Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'onChange'
>): React.JSX.Element {
  return (
    <div className="ox-search-input">
      <Glyph name="search" />
      <input
        {...rest}
        value={value}
        aria-label={label}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <Control
          icon="close"
          size={16}
          label={'Clear ' + label.toLowerCase()}
          onClick={(e) => {
            e.currentTarget.parentElement?.querySelector('input')?.focus()
            onChange('')
          }}
        />
      )}
    </div>
  )
}
const CloseModal = createContext<() => void>(() => {})
export function Cancel({ children }: { children: ReactNode }): React.JSX.Element {
  return <Action onClick={useContext(CloseModal)}>{children}</Action>
}
export function Modal({
  title,
  onClose,
  locked = false,
  children,
  className = ''
}: {
  title: string
  locked?: boolean
  onClose: () => void
  children: ReactNode
  className?: string
}): React.JSX.Element {
  const ref = useRef<HTMLDialogElement>(null)
  const [closing, setClosing] = useState(false)
  function dismiss(): void {
    if (closing || locked) return
    if (
      ref.current?.closest('[data-input="keyboard"]') ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      onClose()
    } else setClosing(true)
  }
  useEffect(() => {
    if (!closing) return
    // Fallback when an interrupted transition has no end event.
    const timer = setTimeout(onClose, 180)
    return () => clearTimeout(timer)
  }, [closing, onClose])
  const id = useId()
  useLayoutEffect(() => {
    const dialog = ref.current!
    const prev = document.activeElement
    dialog.showModal()
    const focus = [...dialog.querySelectorAll<HTMLElement>('[data-initial]')].find(
      (el) => el.getClientRects().length > 0
    )
    if (focus) focus.focus()
    return () => {
      dialog.close()
      if (prev instanceof HTMLElement && prev.isConnected) prev.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={ref}
      data-closing={closing}
      onTransitionEnd={(event) => {
        if (
          closing &&
          event.target === event.currentTarget &&
          event.propertyName === 'opacity' &&
          !event.pseudoElement
        )
          onClose()
      }}
      className={'ox-modal ' + className}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault()
        if (!locked) onClose()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) dismiss()
      }}
    >
      <div className="ox-modal-inner" inert={closing}>
        <div className="ox-modal-heading">
          <h2 id={id}>{title}</h2>
          {!locked && <Control label="Close dialog" icon="close" onClick={dismiss} />}
        </div>
        <div className="ox-modal-notice" />
        <CloseModal.Provider value={dismiss}>{children}</CloseModal.Provider>
      </div>
    </dialog>
  )
}

type PopupProps = {
  label: string
  trigger: ReactNode
  children: (dismiss: () => void) => ReactNode
  className?: string
  buttonClass?: string
  align?: 'left' | 'right'
  title?: string
  onDismiss?: () => void
}
export function Popup({
  label,
  trigger,
  children,
  className = '',
  buttonClass = '',
  align = 'left',
  title,
  onDismiss
}: PopupProps): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const id = useId()
  const [open, setOpen] = useState(false)
  useMenuPosition(open, triggerRef, ref, align)
  function dismiss(): void {
    document.getElementById(id)?.hidePopover()
    document.getElementById(id + '-trigger')?.focus({ preventScroll: true })
  }
  function show(): void {
    const pop = ref.current!,
      el = triggerRef.current!
    if (pop.matches(':popover-open')) {
      dismiss()
      return
    }
    pop.showPopover()
    placeMenu(el, pop, align)
    ;(
      pop.querySelector<HTMLElement>(
        '[data-initial], [aria-checked="true"], [aria-pressed="true"]'
      ) ?? pop.querySelector<HTMLElement>('button:not(:disabled),input')
    )?.focus({ preventScroll: true })
  }
  return (
    <>
      <button
        type="button"
        id={id + '-trigger'}
        ref={triggerRef}
        popoverTarget={id}
        onClick={(e) => {
          e.preventDefault()
          show()
        }}
        title={title}
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        className={'ox-popup-button ' + buttonClass}
      >
        {trigger}
      </button>
      <div
        ref={ref}
        id={id}
        className={'ox-popup ' + className}
        popover="auto"
        aria-label={label}
        role="group"
        onToggle={(e) => {
          const next = e.currentTarget.matches(':popover-open')
          setOpen(next)
          if (!next) onDismiss?.()
        }}
        onBlur={(e) => {
          if (
            e.relatedTarget instanceof HTMLElement &&
            !e.currentTarget.contains(e.relatedTarget) &&
            e.relatedTarget !== triggerRef.current
          ) {
            e.currentTarget.hidePopover()
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            e.preventDefault()
            dismiss()
            return
          }
          if (
            !(e.target instanceof HTMLButtonElement) ||
            !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)
          )
            return
          const items = Array.from(
            e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
          ).filter((item) => item.offsetWidth > 0)
          const index = items.indexOf(e.target)
          e.preventDefault()
          items[
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? items.length - 1
                : (index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
          ]?.focus()
        }}
      >
        {children(() => dismiss())}
      </div>
    </>
  )
}
export function ContactName({ person }: { person: Contact }): React.JSX.Element {
  return (
    <span className="ox-identity">
      <Avatar name={person.name} photo={person.photo} />
      <span>
        <strong>{person.name}</strong>
        <small>{person.org}</small>
      </span>
    </span>
  )
}
