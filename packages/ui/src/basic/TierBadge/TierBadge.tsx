import type { HTMLAttributes } from 'react'
import { cn } from '../../lib/cn'

export type Tier = 'verified' | 'certified' | 'core'

export type TierBadgeProps = {
  tier: Tier
} & Omit<HTMLAttributes<HTMLSpanElement>, 'children'>

const tiers: Record<Tier, { label: string; classes: string }> = {
  verified: { label: 'Verified', classes: 'bg-ink-soft' },
  certified: { label: 'Certified', classes: 'bg-accent' },
  core: { label: 'Nx Core', classes: 'bg-navy' },
}

/** The word is the meaning, so the badge is plain text with no icon. */
export function TierBadge({ tier, className, ...rest }: TierBadgeProps) {
  const { label, classes } = tiers[tier]
  return (
    <span
      {...rest}
      className={cn('inline-block px-2.5 py-1 text-app-caption text-surface', classes, className)}
    >
      {label}
    </span>
  )
}
