import type { HTMLAttributes } from 'react'
import { cn } from '../../lib/cn'

export type Status = 'ok' | 'warn' | 'info' | 'neutral' | 'danger'

export type StatusPillProps = {
  status: Status
  /** The word that carries the status. Colour alone never does. */
  children: string
} & Omit<HTMLAttributes<HTMLSpanElement>, 'children'>

const statuses: Record<Status, string> = {
  ok: 'bg-status-ok-fill text-status-ok',
  warn: 'bg-status-warn-fill text-status-warn',
  info: 'bg-status-info-fill text-status-info',
  neutral: 'bg-status-neutral-fill text-status-neutral',
  danger: 'bg-status-danger-fill text-status-danger',
}

export function StatusPill({ status, children, className, ...rest }: StatusPillProps) {
  if (children.trim() === '') {
    // A pill with no word would show colour alone, so render nothing.
    if (process.env.NODE_ENV !== 'production') {
      console.error('StatusPill: children must be a non-empty word; rendering nothing.')
    }
    return null
  }
  return (
    <span
      {...rest}
      className={cn('inline-block px-2.5 py-[3px] text-app-caption', statuses[status], className)}
    >
      {children}
    </span>
  )
}
