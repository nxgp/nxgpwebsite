import { useId } from 'react'
import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { Button } from '../../basic/Button/Button'

export type ConfirmCardState = 'pending' | 'confirmed' | 'cancelled'

export type ConfirmCardProps = {
  /** Mono label that names the action, for example "Confirm before Scout books". */
  heading: string
  /** What will happen, in one line. */
  detail: ReactNode
  confirmLabel: string
  alternativeLabel: string
  onConfirm: () => void
  onAlternative: () => void
  /** The caller owns the state: Scout never acts until the person has pressed confirm. */
  state?: ConfirmCardState
  /** Shown when `state` is `confirmed`, for example "Booked. Maya will get the invite." */
  confirmedText?: string
  /** Replaces the heading when `state` is `cancelled`, for example "Not booked". */
  cancelledHeading?: string
} & Omit<HTMLAttributes<HTMLElement>, 'children'>

/**
 * Used for any Scout action that sends, books, publishes or changes a record.
 *
 * Focus is the caller's job. When the state changes the confirm button leaves the page,
 * so a keyboard user's focus is lost: move it to something sensible (the card, the
 * message composer or the next control). The card never moves focus on its own.
 *
 * Both outcomes are announced through one `role="status"` element that is always
 * mounted, because screen readers announce changes inside a live region more reliably than
 * a live region that appears already filled. While pending it is empty and visually hidden
 * with `sr-only` (not `display: none`), so it stays in the accessibility tree.
 */
export function ConfirmCard({
  heading,
  detail,
  confirmLabel,
  alternativeLabel,
  onConfirm,
  onAlternative,
  state = 'pending',
  confirmedText = 'Done.',
  cancelledHeading = 'Not done',
  className,
  ...rest
}: ConfirmCardProps) {
  const headingId = useId()
  const cancelled = state === 'cancelled'
  return (
    <section
      {...rest}
      aria-labelledby={headingId}
      className={cn(
        'flex flex-col p-3.5',
        // The board's fill is a near-white tint with no token. wash at one-fifth opacity over white matches it
        // to within one step, and follows the token if wash changes.
        cancelled ? 'gap-1.5 border border-hairline' : 'gap-2.5 border border-accent bg-wash/20',
        className,
      )}
    >
      <span id={headingId} className={cn('label-app text-[10.5px]', cancelled ? 'text-ink-soft' : 'text-accent')}>
        {cancelled ? cancelledHeading : heading}
      </span>
      {!cancelled && <div className="text-app-small text-navy">{detail}</div>}
      {state === 'pending' && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={onConfirm}>
            {confirmLabel}
          </Button>
          <Button size="sm" variant="secondary" onClick={onAlternative}>
            {alternativeLabel}
          </Button>
        </div>
      )}
      <div role="status" className="empty:sr-only">
        {state === 'confirmed' && <span className="text-[13px] text-status-ok">{confirmedText}</span>}
        {cancelled && (
          <span className="text-app-small text-ink-soft">
            {/* Two sentences, so a detail without a full stop doesn't run into the second. */}
            <span className="block">{detail}</span>{' '}
            <span className="block">Nothing was sent.</span>
          </span>
        )}
      </div>
    </section>
  )
}
