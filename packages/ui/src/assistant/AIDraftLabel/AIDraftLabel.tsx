import type { HTMLAttributes } from 'react'
import { cn } from '../../lib/cn'

/** `peri` is for labels on dark (navy or black) panels, where accent fails contrast. */
export type AIDraftLabelTone = 'accent' | 'ok' | 'peri'

export type AIDraftLabelProps = {
  /** Required. What Scout drafted from and who checked it, for example "Scout draft, checked by NXGP". */
  children: string
  /** `accent` is the default. `ok` is for a positive signal such as "Fits you · Scout". */
  tone?: AIDraftLabelTone
} & Omit<HTMLAttributes<HTMLSpanElement>, 'children'>

const tones: Record<AIDraftLabelTone, string> = {
  accent: 'text-accent',
  ok: 'text-status-ok',
  peri: 'text-peri',
}

/**
 * Anything Scout wrote carries one of these. It is visible text, read by screen readers
 * as it is. The words carry the meaning, so the tone is never the only signal.
 */
export function AIDraftLabel({ children, tone = 'accent', className, ...rest }: AIDraftLabelProps) {
  if (typeof children !== 'string' || !children.trim()) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('AIDraftLabel: children (the label text) is required; rendering nothing.')
    }
    return null
  }
  return (
    <span {...rest} className={cn('label-app text-[10.5px]', tones[tone], className)}>
      {children}
    </span>
  )
}
