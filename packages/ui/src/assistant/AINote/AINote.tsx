import { useId } from 'react'
import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { AIDraftLabel } from '../AIDraftLabel/AIDraftLabel'

export type AINoteVariant = 'note' | 'panel'

export type AINoteProps = {
  /** Required. Says what Scout drafted from and who checked it. Without it nothing renders. */
  label: string
  /** `note` has a wash fill. `panel` has a navy border, for panels that take input. */
  variant?: AINoteVariant
  /** Optional provenance line under the body, for example what the note was built from. */
  footer?: ReactNode
  children: ReactNode
} & Omit<HTMLAttributes<HTMLElement>, 'children' | 'aria-label' | 'aria-labelledby'>

const variants: Record<AINoteVariant, string> = {
  note: 'bg-wash text-navy',
  panel: 'border border-navy bg-surface text-ink',
}

/**
 * Anything Scout wrote. A region named by its label, so screen reader users can find it
 * and know it is Scout's.
 */
export function AINote({ label, variant = 'note', footer, className, children, ...rest }: AINoteProps) {
  const labelId = useId()
  if (typeof label !== 'string' || !label.trim()) {
    // Unlabelled AI text is the thing this component exists to prevent.
    if (process.env.NODE_ENV !== 'production') {
      console.error('AINote: label is required; rendering nothing.')
    }
    return null
  }
  return (
    // Named by its visible label (aria-labelledby), so the name isn't read twice.
    <section
      {...rest}
      aria-labelledby={labelId}
      className={cn('flex flex-col gap-1.5 px-4 py-3.5', variants[variant], className)}
    >
      <AIDraftLabel id={labelId}>{label}</AIDraftLabel>
      <div className="text-app-small leading-relaxed">{children}</div>
      {footer ? <div className="text-app-caption text-ink-soft">{footer}</div> : null}
    </section>
  )
}
