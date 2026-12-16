import type { ButtonHTMLAttributes, ReactNode } from 'react'
import './button.css'

export type ButtonStyle = 'primary' | 'secondary' | 'tertiary' | 'danger'
export type ButtonSize = 'small' | 'medium' | 'large'

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  children: ReactNode
  buttonStyle?: ButtonStyle
  size?: ButtonSize
  loading?: boolean
}

/** OutreachMax Figma: Button / Small, Medium, Large (8:85, 8:135, 8:185). */
export function Button({
  children,
  buttonStyle = 'primary',
  size = 'medium',
  loading = false,
  disabled,
  className,
  type = 'button',
  ...rest
}: ButtonProps): React.JSX.Element {
  return (
    <button
      {...rest}
      type={type}
      className={['om-button', className].filter(Boolean).join(' ')}
      data-style={buttonStyle}
      data-size={size}
      data-loading={loading || undefined}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
    >
      {loading ? 'Loading...' : children}
    </button>
  )
}
