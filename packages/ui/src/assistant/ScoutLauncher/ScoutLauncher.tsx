import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from 'react'
import { cn } from '../../lib/cn'

export type ScoutLauncherVariant = 'light' | 'dark'

type ScoutLauncherOwnProps = {
  /** `light` for client headers. `dark` for the navy and black sidebars. */
  variant: ScoutLauncherVariant
  /** Defaults to "Ask Scout". */
  children?: ReactNode
  className?: string
}

type ScoutLauncherAsButtonProps = ScoutLauncherOwnProps &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, keyof ScoutLauncherOwnProps | 'aria-haspopup' | 'disabled'> & {
    href?: undefined
  }

type ScoutLauncherAsLinkProps = ScoutLauncherOwnProps &
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, keyof ScoutLauncherOwnProps> & { href: string }

/**
 * Renders an `<a>` when given `href`, otherwise a `<button type="button">` that opens the
 * Scout dialog. The button form always sets `aria-haspopup="dialog"`; pass `aria-expanded` and
 * `aria-controls` from the owner of the dialog.
 */
export type ScoutLauncherProps = ScoutLauncherAsButtonProps | ScoutLauncherAsLinkProps

// min-h-touch keeps the 44px target. No disabled state exists, so cursor-pointer sits on the base.
const base = 'focus-ring min-h-touch cursor-pointer items-center border text-[13.5px]'

const variants: Record<ScoutLauncherVariant, string> = {
  light: 'inline-flex gap-2 border-accent bg-transparent px-3.5 py-2 font-medium text-accent hover:bg-wash',
  // The accent focus ring is nearly invisible on navy and black, so the ring takes the
  // periwinkle token there.
  dark: 'flex gap-2.5 border-peri/55 px-3 py-2.5 text-surface [--focus-ring-color:var(--color-peri)] hover:border-peri hover:bg-surface/5',
}

/** The Scout mark. Decorative, so it is hidden: the name is the text beside it. */
function ScoutMark() {
  return (
    <span
      aria-hidden="true"
      className="grid size-5 shrink-0 place-items-center bg-accent text-[10.5px] font-semibold text-surface"
    >
      S
    </span>
  )
}

export function ScoutLauncher(props: ScoutLauncherProps) {
  const { variant, children = 'Ask Scout', className, ...rest } = props
  const classes = cn(base, variants[variant], className)

  if (rest.href !== undefined) {
    return (
      <a {...rest} className={classes}>
        <ScoutMark />
        {children}
      </a>
    )
  }

  const { href: _href, ...buttonRest } = rest
  return (
    <button type="button" {...buttonRest} aria-haspopup="dialog" className={classes}>
      <ScoutMark />
      {children}
    </button>
  )
}
