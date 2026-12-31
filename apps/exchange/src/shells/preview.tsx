import { Button } from '@nxgp/ui/basic/Button'
import { PageHeader } from '@nxgp/ui/layout/PageHeader'
import { notFound } from 'next/navigation'
import type { ShellKind, ShellPageInfo } from './nav'
import { SHELLS, findPage, pageHref } from './nav'
import { ShellPage, headerSize } from './ShellPage'
import { ShellEmpty, ShellError, ShellLoading } from './ShellStates'

// The placeholder pages behind the temporary /exchange/shells/* preview routes. They show each
// shell with the board 23 states and nothing else: no data, no sign-in, no Scout logic.

export const PREVIEW_STATES = ['empty', 'loading', 'error'] as const
export type PreviewState = (typeof PREVIEW_STATES)[number]

const stateLabels: Record<PreviewState, string> = { empty: 'Empty', loading: 'Loading', error: 'Error' }

/** `?state=` from the URL. Anything missing or unknown is `empty`. */
export function parseState(value: string | string[] | undefined): PreviewState {
  const first = Array.isArray(value) ? value[0] : value
  return PREVIEW_STATES.find((state) => state === first) ?? 'empty'
}

function stateHref(kind: ShellKind, page: ShellPageInfo, state: PreviewState): string {
  const href = pageHref(kind, page.slug)
  return state === 'empty' ? href : `${href}?state=${state}`
}

/** Links to the three states of this page, so a reviewer can see each without editing the URL. */
function StateLinks({ kind, page, current }: { kind: ShellKind; page: ShellPageInfo; current: PreviewState }) {
  return (
    <nav aria-label="Preview states" className="flex flex-wrap gap-1">
      {PREVIEW_STATES.map((state) => (
        <Button
          key={state}
          variant="text"
          size="sm"
          href={stateHref(kind, page, state)}
          aria-current={state === current ? 'true' : undefined}
          className={state === current ? 'underline underline-offset-4' : undefined}
        >
          {stateLabels[state]}
        </Button>
      ))}
    </nav>
  )
}

/**
 * One placeholder page in a shell. `slug` is the segment under the shell's layout (`null` for
 * its index). An unknown slug is a 404 (the `[page]` layout rejects it first). Errors
 * render inline here; the routes' `error.tsx` shows the same state for real errors.
 */
export function PreviewPage({ kind, slug, state }: { kind: ShellKind; slug: string | null; state: PreviewState }) {
  const page = findPage(kind, slug)
  if (!page) notFound()

  // Sub-pages lead back to the shell's first page (its index). The index itself has no empty-state action.
  const first = SHELLS[kind].items[0]
  const back = page.slug === first.slug ? undefined : { page: first, href: pageHref(kind, first.slug) }
  const header = (
    <PageHeader
      size={headerSize(kind)}
      title={page.label}
      description={headerSize(kind) === 'page' ? 'A placeholder page in the app shell preview.' : undefined}
      actions={<StateLinks kind={kind} page={page} current={state} />}
    />
  )
  return (
    <ShellPage kind={kind} header={header}>
      {state === 'loading' ? (
        <ShellLoading label={page.label} />
      ) : state === 'error' ? (
        <ShellError retryHref={stateHref(kind, page, 'empty')} />
      ) : (
        <ShellEmpty back={back} />
      )}
    </ShellPage>
  )
}
