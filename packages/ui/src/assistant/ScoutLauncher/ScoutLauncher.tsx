import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode, Ref } from 'react'
import { cn } from '../../lib/cn'

export type ScoutLauncherVariant = 'light' | 'dark'

type ScoutLauncherOwnProps = {
  /** `light` for client headers. `dark` for the navy and black sidebars. */
  variant: ScoutLauncherVariant
  /** Defaults to "Ask Scout". */
  children?: ReactNode
  /**
   * Below `sm` (640px) show only the S mark, as a 44 by 44 target. The label stays in the
   * accessible name at every width. From `sm` up it looks the same as without this prop.
   */
  compact?: boolean
  className?: string
}

type ScoutLauncherAsButtonProps = ScoutLauncherOwnProps &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, keyof ScoutLauncherOwnProps | 'aria-haspopup' | 'disabled'> & {
    href?: undefined
    /** The button, so the owner of the dialog can return focus to it (see `AskScout`). */
    ref?: Ref<HTMLButtonElement>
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
const base = 'focus-ring min-h-touch cursor-pointer items-center border text-app-small'

const variants: Record<ScoutLauncherVariant, string> = {
  light: 'inline-flex gap-2 border-accent bg-transparent px-3.5 py-2 font-medium text-accent hover:bg-wash',
  // The accent focus ring is nearly invisible on navy and black, so the ring takes the
  // periwinkle token there.
  dark: 'flex gap-2.5 border-peri/55 px-3 py-2.5 text-surface focus-ring-on-dark hover:border-peri hover:bg-surface/5',
}

// Below sm only the mark shows: a 44 by 44 target with the mark centred. From sm up these
// classes change nothing (the label is wider than 44px).
const compactClasses = 'min-w-touch max-sm:justify-center max-sm:px-0'

/** The Scout mark. Decorative, so it is hidden: the name is the text beside it. */
function ScoutMark() {
  return (
    <span
      aria-hidden="true"
      className="grid size-5 shrink-0 place-items-center bg-accent text-app-label tracking-normal font-semibold text-surface"
    >
      S
    </span>
  )
}

export function ScoutLauncher(props: ScoutLauncherProps) {
  const { variant, children = 'Ask Scout', compact = false, className, ...rest } = props
  const classes = cn(base, variants[variant], compact && compactClasses, className)
  // sr-only keeps the text in the accessible name while only the mark shows on a phone.
  const label = compact ? <span className="max-sm:sr-only">{children}</span> : children

  if (rest.href !== undefined) {
    return (
      <a {...rest} className={classes}>
        <ScoutMark />
        {label}
      </a>
    )
  }

  const { href: _href, ...buttonRest } = rest
  return (
    <button type="button" {...buttonRest} aria-haspopup="dialog" className={classes}>
      <ScoutMark />
      {label}
    </button>
  )
}
