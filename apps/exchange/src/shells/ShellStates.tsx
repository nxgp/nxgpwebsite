import { Button } from '@nxgp/ui/basic/Button'
import { EmptyState } from '@nxgp/ui/states/EmptyState'
import { ErrorState } from '@nxgp/ui/states/ErrorState'
import { Skeleton } from '@nxgp/ui/states/Skeleton'
import type { ShellPageInfo } from './nav'

// The board 23 states as the shells use them. Each says what happened and gives one next step,
// except the empty state on a shell's own index page, where the nav is the way on.
// The copy is neutral on purpose: no time commitments and no example data from the boards.
// Their actions are secondary buttons: the client header's "New brief" is the view's one primary.

/**
 * A placeholder page: nothing is built here yet. On a sub-page, pass `back` (the shell's first
 * page) as the one next step. A shell's index passes nothing: a link to the page you're on goes
 * nowhere.
 */
export function ShellEmpty({ back }: { back?: { page: ShellPageInfo; href: string } }) {
  return (
    <EmptyState
      title="Nothing here yet"
      headingLevel={2}
      primaryAction={
        back ? (
          <Button variant="secondary" href={back.href}>
            Back to {back.page.label}
          </Button>
        ) : undefined
      }
    >
      This page isn&apos;t built yet.
    </EmptyState>
  )
}

/** A page that is loading: grey placeholders, announced as "Loading {label}". */
export function ShellLoading({ label = 'page' }: { label?: string }) {
  return <Skeleton variant="list" label={label} />
}

/**
 * A page that didn't load. Pass `onRetry` from an error boundary (`error.tsx` gets `retry`), or
 * `retryHref` where a link does the retry. `live` announces it at once; set it in the boundary,
 * where the error appears after the person did something.
 */
export function ShellError({
  onRetry,
  retryHref,
  live = false,
}: {
  onRetry?: () => void
  retryHref?: string
  live?: boolean
}) {
  const action = onRetry ? (
    <Button variant="secondary" onClick={onRetry}>
      Try again
    </Button>
  ) : retryHref ? (
    <Button variant="secondary" href={retryHref}>
      Try again
    </Button>
  ) : null
  return (
    <ErrorState title="This page didn't load" headingLevel={2} live={live} primaryAction={action}>
      Something went wrong on our side. Try again, or choose another page.
    </ErrorState>
  )
}
