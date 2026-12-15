import type { HTMLAttributes } from 'react'
import { cn } from '../../lib/cn'

export type SourceChipProps = {
  /** Required. Names the source, for example "Maya: case studies". */
  label: string
  /** With `href` the chip is a link to the source. Without it, plain text. */
  href?: string
} & Omit<HTMLAttributes<HTMLElement>, 'children'>

const base = 'inline-flex items-center border border-hairline bg-surface px-2 py-0.5 text-app-caption text-accent'

// An inline link chip, like Chip: the WCAG 2.2 AA minimum target of 24px, not the 44px
// used for full-size controls. cursor-pointer is only on the link form.
const link = 'focus-ring min-h-6 cursor-pointer hover:border-navy hover:text-navy'

export function SourceChip({ label, href, className, ...rest }: SourceChipProps) {
  if (typeof label !== 'string' || !label.trim()) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('SourceChip: label is required; rendering nothing.')
    }
    return null
  }
  if (href !== undefined) {
    return (
      <a {...rest} href={href} className={cn(base, link, className)}>
        {label}
      </a>
    )
  }
  return (
    <span {...rest} className={cn(base, className)}>
      {label}
    </span>
  )
}
