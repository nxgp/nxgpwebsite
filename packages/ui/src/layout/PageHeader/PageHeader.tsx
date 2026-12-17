import type { ReactNode } from 'react'
import { cn } from '../../lib/cn'

export type PageHeaderSize = 'page' | 'bar'

export type PageHeaderProps = {
  /** Required. The page's one `h1`. */
  title: string
  /** A short label above the title. */
  eyebrow?: string
  /** One or two sentences under the title. */
  description?: ReactNode
  /** Small secondary text on the right, for example "Updated just now". */
  meta?: ReactNode
  /** Buttons on the right. They wrap under the title on narrow screens. */
  actions?: ReactNode
  /** `page` is a stacked heading. `bar` is the white bar across the top of an Ops page (boards 08 and 20). */
  size?: PageHeaderSize
  className?: string
}

/**
 * The heading of a page: the `h1`, with an optional eyebrow, description, meta and actions.
 * Use `size="bar"` for the one-row white bar at the top of an Ops page.
 */
export function PageHeader({
  title,
  eyebrow,
  description,
  meta,
  actions,
  size = 'page',
  className,
}: PageHeaderProps) {
  if (typeof title !== 'string' || !title.trim()) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('PageHeader: title is required; rendering nothing.')
    }
    return null
  }

  if (size === 'bar') {
    return (
      <header
        className={cn('flex flex-wrap items-center gap-4 border-b border-line bg-surface px-7 py-[22px]', className)}
      >
        {eyebrow ? <p className="label-app m-0 text-accent">{eyebrow}</p> : null}
        <h1 className="m-0 text-app-h2 text-navy">{title}</h1>
        {description ? <div className="max-w-[65ch] text-app-small text-ink-soft">{description}</div> : null}
        {meta ? <div className="ml-auto text-app-caption text-ink-soft">{meta}</div> : null}
        {actions ? (
          <div className={cn('flex flex-wrap gap-2', meta ? '' : 'ml-auto')}>{actions}</div>
        ) : null}
      </header>
    )
  }

  return (
    <header className={cn('flex flex-col gap-3', className)}>
      {eyebrow ? <p className="label-app m-0 text-accent">{eyebrow}</p> : null}
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-80 flex-col gap-2">
          <h1 className="m-0 text-app-h1 text-navy">{title}</h1>
          {description ? <div className="max-w-[65ch] text-app-body text-ink-soft">{description}</div> : null}
        </div>
        {meta || actions ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:ml-auto">
            {meta ? <div className="text-app-caption text-ink-soft">{meta}</div> : null}
            {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
          </div>
        ) : null}
      </div>
    </header>
  )
}
