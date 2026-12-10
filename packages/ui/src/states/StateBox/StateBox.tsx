import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '../../lib/cn'

/**
 * Internal building blocks shared by the state patterns (board 23). There is no `index.ts` next to
 * this file on purpose: nothing here is part of the package's public surface.
 */

export type StateBoxTone = 'default' | 'emphasis' | 'warn'

const tones: Record<StateBoxTone, string> = {
  default: 'border-line bg-surface',
  // The board uses a navy border for an expired or revoked link.
  emphasis: 'border-navy bg-surface',
  // The board's save-failed border and fill have no tokens: a translucent status-warn border and status-warn-fill stand in.
  warn: 'border-status-warn/40 bg-status-warn-fill',
}

export type StateBoxProps = { tone?: StateBoxTone } & HTMLAttributes<HTMLDivElement>

/** The card every state sits in: 1px border, square corners, 22px padding, 150px minimum height. */
export function StateBox({ tone = 'default', className, ...rest }: StateBoxProps) {
  return (
    <div
      {...rest}
      className={cn('flex min-h-[150px] flex-col gap-3 border p-[22px]', tones[tone], className)}
    />
  )
}

export type StateHeadingLevel = 2 | 3 | 4

/** The state's title, as a heading at the level the page needs. Every level looks the same. */
export function StateHeading({ level, children }: { level: StateHeadingLevel; children: ReactNode }) {
  const Tag = `h${level}` as const
  return <Tag className="m-0 text-[16px] font-medium text-navy">{children}</Tag>
}

/** The one sentence under the title. */
export function StateText({ children }: { children: ReactNode }) {
  return <p className="m-0 text-app-small leading-relaxed text-ink-soft">{children}</p>
}

/** The row of actions. Callers pass Buttons; nothing here styles them. */
export function StateActions({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap gap-2">{children}</div>
}
