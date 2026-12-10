import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { StateActions } from '../StateBox/StateBox'

export type NoticeTone = 'warn' | 'info'

export type NoticeProps = {
  /** `warn` for a status that holds something back, `info` for context. */
  tone: NoticeTone
  /**
   * The sentence. Start it with a word that states the status, for example "In review." or
   * "You're viewing a private link.", so the notice never relies on its colour.
   */
  children: ReactNode
  /** The next step, usually a secondary `Button`, shown under the notice. */
  action?: ReactNode
} & Omit<HTMLAttributes<HTMLDivElement>, 'children'>

const tones: Record<NoticeTone, string> = {
  warn: 'bg-status-warn-fill text-status-warn',
  info: 'bg-wash text-navy',
}

/** A visibility notice (board 23, Review and visibility): what the person is seeing and why. */
export function Notice({ tone, children, action, className, ...rest }: NoticeProps) {
  return (
    <div {...rest} className={cn('flex flex-col gap-3', className)}>
      <div className={cn('px-3.5 py-3 text-app-small', tones[tone])}>{children}</div>
      {action ? <StateActions>{action}</StateActions> : null}
    </div>
  )
}
