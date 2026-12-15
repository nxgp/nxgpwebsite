import type { ReactNode } from 'react'
import { cn } from '../../lib/cn'

export type SkipLinkProps = {
  /** The `id` of the main region it jumps to. Defaults to "content". */
  targetId?: string
  /** Defaults to "Skip to content". */
  children?: ReactNode
  className?: string
}

/**
 * The first Tab stop on a page: it jumps past the header or sidebar to the main region.
 * Hidden until it has focus, then shown at the top left. The target should be
 * `<main id="content" tabIndex={-1}>` so focus can land on it.
 */
export function SkipLink({ targetId = 'content', children = 'Skip to content', className }: SkipLinkProps) {
  return (
    <a
      href={`#${targetId}`}
      className={cn(
        'focus-ring sr-only focus:not-sr-only focus:absolute focus:top-0 focus:left-0 focus:z-50',
        'focus:min-h-touch focus:border focus:border-accent focus:bg-surface focus:px-4 focus:py-2 focus:text-accent',
        className,
      )}
    >
      {children}
    </a>
  )
}
