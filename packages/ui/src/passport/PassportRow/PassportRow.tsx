import type { HTMLAttributes } from 'react'
import { cn } from '../../lib/cn'

export type PassportEvidence = {
  href: string
  /** Visible link text, for example "Replay". The row title is added for screen readers. */
  label: string
}

export type PassportRowProps = {
  title: string
  subtitle?: string
  /** 0 to 100. Values outside the range are clamped. */
  score: number
  /** 0 to 100. Where the tick sits on the bar. Values outside the range are clamped. */
  passLine: number
  /** Required. Without a link to evidence the row renders nothing. */
  evidence: PassportEvidence
} & Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'children'>

const clamp = (n: number) => (Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0)

export function PassportRow({
  title,
  subtitle,
  score,
  passLine,
  evidence,
  className,
  ...rest
}: PassportRowProps) {
  if (!evidence?.href?.trim()) {
    // No evidence, no row: a claim on a passport must link to what backs it.
    if (process.env.NODE_ENV !== 'production') {
      console.error('PassportRow: evidence.href is required; rendering nothing.')
    }
    return null
  }
  const s = clamp(score)
  const p = clamp(passLine)

  return (
    <div
      {...rest}
      className={cn(
        'grid grid-cols-1 items-center gap-2 border border-line px-3.5 py-3 text-app-small sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_minmax(70px,auto)] sm:gap-3.5',
        className,
      )}
    >
      <span className="min-w-0">
        <span className="block font-medium text-navy">{title}</span>
        {subtitle && <span className="block text-app-caption text-ink-faint">{subtitle}</span>}
      </span>
      <span className="flex min-w-0 items-center gap-2.5">
        {/* The bar and the number are for eyes. The sentence below is for screen readers. */}
        <span aria-hidden="true" className="relative h-2 min-w-0 flex-1 bg-line">
          <span className="absolute inset-y-0 left-0 bg-accent" style={{ width: `${s}%` }} />
          <span
            className="absolute -top-1 -bottom-1 w-0.5 -translate-x-1/2 bg-navy"
            style={{ left: `${p}%` }}
          />
        </span>
        <strong aria-hidden="true" className="font-medium tabular-nums">
          {s}
        </strong>
        <span className="sr-only">{`Score ${s} of 100, pass line ${p}`}</span>
      </span>
      <a
        href={evidence.href}
        className="focus-ring inline-flex min-h-touch cursor-pointer items-center justify-self-start font-medium text-accent hover:text-navy"
      >
        {evidence.label}
        <span className="sr-only">{`: ${title}`}</span>
      </a>
    </div>
  )
}
