import type { HTMLAttributes } from 'react'
import { cn } from '../../lib/cn'
import { LiveMessage } from '../StateBox/LiveMessage'
import { StateBox } from '../StateBox/StateBox'

export type SkeletonVariant = 'list' | 'profile'

export type SkeletonProps = {
  /** `profile` is one avatar, two lines and three lines. `list` is four rows of avatar and two lines. */
  variant: SkeletonVariant
  /** What is loading, for example "shortlist". Screen readers hear "Loading shortlist". */
  label: string
} & Omit<HTMLAttributes<HTMLDivElement>, 'children'>

// No board token for the grey: `bg-line` matches it. The pulse stops for people who ask for less motion.
const bar = 'h-3 bg-line motion-safe:animate-pulse'
const square = 'shrink-0 bg-line motion-safe:animate-pulse'

function Row({ size, first, second }: { size: string; first: string; second: string }) {
  return (
    <div className="flex items-center gap-3.5">
      <span className={cn(square, size)} />
      <span className="flex flex-1 flex-col gap-2">
        <span className={cn(bar, first)} />
        <span className={cn(bar, second)} />
      </span>
    </div>
  )
}

/**
 * Grey placeholders for a list or profile that is loading (board 23, Loading). Screen readers
 * hear "Loading {label}" through a hidden status that is announced once the skeleton appears;
 * the bars are hidden from them. It never shows a bare spinner or a blank area.
 *
 * The skeleton itself is not `aria-busy`. If the page has a container that the loaded content
 * will fill (a list or a profile region), set `aria-busy` on that container while it loads.
 */
export function Skeleton({ variant, label, className, ...rest }: SkeletonProps) {
  if (typeof label !== 'string' || !label.trim()) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('Skeleton: label (what is loading) is required; rendering nothing.')
    }
    return null
  }
  return (
    <StateBox {...rest} className={className}>
      <LiveMessage text={`Loading ${label}`} />
      <div aria-hidden="true" className="flex flex-col gap-3">
        {variant === 'profile' ? (
          <>
            <Row size="size-12" first="w-2/5" second="w-[65%]" />
            <span className={cn(bar, 'w-[90%]')} />
            <span className={cn(bar, 'w-3/4')} />
            <span className={cn(bar, 'w-[55%]')} />
          </>
        ) : (
          <>
            <Row size="size-10" first="w-2/5" second="w-[65%]" />
            <Row size="size-10" first="w-1/2" second="w-3/4" />
            <Row size="size-10" first="w-[35%]" second="w-3/5" />
            <Row size="size-10" first="w-[45%]" second="w-[70%]" />
          </>
        )}
      </div>
    </StateBox>
  )
}
