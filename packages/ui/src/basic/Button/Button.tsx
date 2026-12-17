import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from 'react'
import { cn } from '../../lib/cn'

export type ButtonVariant = 'primary' | 'secondary' | 'text'
export type ButtonSize = 'md' | 'sm'

type ButtonOwnProps = {
  /** One primary per view. */
  variant?: ButtonVariant
  /** `sm` is the ConfirmCard size. Both share one text size and differ by padding; both stay at least 44px tall. */
  size?: ButtonSize
  disabled?: boolean
  className?: string
  children: ReactNode
}

type ButtonAsButtonProps = ButtonOwnProps &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, keyof ButtonOwnProps> & { href?: undefined }

type ButtonAsLinkProps = ButtonOwnProps &
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, keyof ButtonOwnProps> & { href: string }

/** Renders an `<a>` when given `href`, otherwise a `<button type="button">`. */
export type ButtonProps = ButtonAsButtonProps | ButtonAsLinkProps

const base =
  'focus-ring inline-flex min-h-touch min-w-touch items-center justify-center font-medium'

const variants: Record<ButtonVariant, string> = {
  // cursor-pointer lives on the enabled variants, not the base, so it can't override
  // cursor-not-allowed on a disabled button.
  primary: 'cursor-pointer border border-accent bg-accent text-surface hover:border-navy hover:bg-navy',
  secondary: 'cursor-pointer border border-hairline bg-surface text-navy hover:border-navy',
  text: 'cursor-pointer border-0 bg-transparent text-accent hover:text-navy',
}

const sizes: Record<ButtonVariant, Record<ButtonSize, string>> = {
  primary: { md: 'px-5 py-3 text-app-small', sm: 'px-3.5 py-2 text-app-small' },
  secondary: { md: 'px-5 py-3 text-app-small', sm: 'px-3.5 py-2 text-app-small' },
  text: { md: 'px-2 py-3 text-app-small', sm: 'px-2 py-2 text-app-small' },
}

// The border matches the fill, so it looks borderless (as on the board) but keeps the
// same box size as the other variants when they sit in a row.
const disabledClasses = 'cursor-not-allowed border border-line bg-line text-ink-soft'

export function Button(props: ButtonProps) {
  const { variant = 'primary', size = 'md', disabled = false, className, children, ...rest } = props
  const classes = cn(
    base,
    sizes[variant][size],
    disabled ? disabledClasses : variants[variant],
    className,
  )

  if (rest.href !== undefined) {
    if (disabled) {
      // A link without href is not focusable and not activatable. role="link" keeps the
      // name and "disabled" state announced; the handlers are dropped on purpose.
      const { href: _href, onClick: _onClick, ...anchorRest } = rest
      return (
        <a {...anchorRest} role="link" aria-disabled="true" className={classes}>
          {children}
        </a>
      )
    }
    return (
      <a {...rest} className={classes}>
        {children}
      </a>
    )
  }

  const { href: _href, ...buttonRest } = rest
  return (
    <button type="button" {...buttonRest} disabled={disabled} className={classes}>
      {children}
    </button>
  )
}
