import type { HTMLAttributes } from 'react'
import { cn } from '../../lib/cn'

export type ChipVariant = 'default' | 'verified' | 'filter'

export type ChipProps = {
  variant?: ChipVariant
  label: string
  /** Filter chips only: turns the label into a button that calls this. */
  onEdit?: () => void
  /** Filter chips only: adds a remove button that calls this. */
  onRemove?: () => void
} & Omit<HTMLAttributes<HTMLSpanElement>, 'children'>

const variants: Record<ChipVariant, string> = {
  default: 'border-hairline bg-surface text-ink-soft',
  verified: 'border-accent bg-wash text-navy',
  // The accent border marks a filter Scout set. Put filter chips in a labelled group
  // (for example "Filters Scout set") so that meaning doesn't rest on colour alone.
  filter: 'border-accent bg-surface text-navy',
}

// The kit's chip is about 26px tall. The inner buttons keep to the WCAG 2.2 AA minimum
// target size of 24px instead of the 44px used for full-size controls.
const innerButton = 'focus-ring inline-flex min-h-6 cursor-pointer items-center hover:text-accent'

export function Chip({
  variant = 'default',
  label,
  onEdit,
  onRemove,
  className,
  ...rest
}: ChipProps) {
  const isFilter = variant === 'filter'
  return (
    <span
      {...rest}
      className={cn(
        'inline-flex items-center gap-1 border px-2.5 py-[3px] text-app-caption',
        variants[variant],
        className,
      )}
    >
      {isFilter && onEdit ? (
        <button
          type="button"
          onClick={onEdit}
          aria-label={`Edit filter: ${label}`}
          className={innerButton}
        >
          {label}
        </button>
      ) : (
        label
      )}
      {variant === 'verified' && (
        <>
          <span aria-hidden="true">✓</span>
          <span className="sr-only"> (verified)</span>
        </>
      )}
      {isFilter && onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove filter: ${label}`}
          className={cn(innerButton, 'min-w-6 justify-center')}
        >
          <span aria-hidden="true">×</span>
        </button>
      )}
    </span>
  )
}
