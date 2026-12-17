import type { HTMLAttributes, LiHTMLAttributes, ReactNode } from 'react'
import { cn } from '../../lib/cn'

export type TrackerStepState = 'done' | 'current' | 'upcoming'

export type TrackerProps = HTMLAttributes<HTMLOListElement>

/**
 * The list that holds the steps. `role="list"` is explicit because `list-none` makes Safari
 * stop announcing the list.
 */
export function Tracker({ className, ...rest }: TrackerProps) {
  return (
    <ol
      role="list"
      {...rest}
      className={cn('m-0 list-none border border-line bg-surface p-0', className)}
    />
  )
}

export type TrackerStepProps = {
  state: TrackerStepState
  /** Shown in the circle for current and upcoming steps. Done steps show a check instead. */
  number: number
  title: ReactNode
  subtitle?: ReactNode
  /**
   * Right-hand slot, for example text or a StatusPill. Done steps show "Done" in the ok tone
   * when this is left out.
   */
  status?: ReactNode
  /**
   * Expanded content, shown under the row and aligned with the title. Usually the current step,
   * but any state may have it (an upcoming step can hold a picker, as on the onboarding screen).
   */
  children?: ReactNode
} & Omit<LiHTMLAttributes<HTMLLIElement>, 'title' | 'children'>

const circles: Record<TrackerStepState, string> = {
  done: 'bg-accent',
  current: 'box-border border-2 border-accent text-accent',
  // text-ink-soft rather than text-slate: slate is borderline for 4.5:1 on white at this size.
  upcoming: 'box-border border border-hairline text-ink-soft',
}

const stateWords: Record<TrackerStepState, string> = {
  done: 'Done: ',
  current: 'Current step: ',
  upcoming: 'Upcoming: ',
}

export function TrackerStep({
  state,
  number,
  title,
  subtitle,
  status,
  children,
  className,
  ...rest
}: TrackerStepProps) {
  // The default "Done" is hidden from screen readers: the sr-only "Done: " before the title says it.
  const showStatus =
    status ??
    (state === 'done' ? (
      <span aria-hidden="true" className="text-status-ok">
        Done
      </span>
    ) : null)
  return (
    <li
      {...rest}
      aria-current={state === 'current' ? 'step' : undefined}
      className={cn(
        'flex flex-col gap-3.5 border-b border-line px-3.5 py-3 last:border-b-0 sm:px-5',
        state === 'current' ? 'bg-wash sm:py-5' : 'sm:py-4',
        className,
      )}
    >
      <div className="grid grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-3.5">
        <span
          aria-hidden="true"
          className={cn(
            'grid size-7 place-items-center rounded-full text-app-caption',
            circles[state],
          )}
        >
          {state === 'done' ? (
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              className="text-surface"
            >
              <path d="M4 12l5 5L20 6" />
            </svg>
          ) : (
            number
          )}
        </span>
        <div className="min-w-0">
          <div
            className={cn(
              'text-app-small font-medium',
              state === 'upcoming' ? 'text-ink-soft' : 'text-navy',
            )}
          >
            <span className="sr-only">{stateWords[state]}</span>
            {title}
          </div>
          {subtitle && (
            <div
              className={cn('text-app-caption', state === 'current' ? 'text-ink-soft' : 'text-ink-faint')}
            >
              {subtitle}
            </div>
          )}
        </div>
        {showStatus && <div className="text-app-caption">{showStatus}</div>}
      </div>
      {children && <div className="ml-[46px]">{children}</div>}
    </li>
  )
}
