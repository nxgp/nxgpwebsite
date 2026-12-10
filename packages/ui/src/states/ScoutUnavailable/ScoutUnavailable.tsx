import type { HTMLAttributes, ReactNode } from 'react'
import { Button } from '../../basic/Button/Button'
import { StateActions, StateBox, StateHeading, StateText } from '../StateBox/StateBox'
import type { StateHeadingLevel } from '../StateBox/StateBox'

export type ScoutUnavailableProps = {
  /** Defaults to "Scout is unavailable right now". */
  title?: string
  /**
   * Replaces the body. The default says "Everything else on this page still works. Drafts you
   * accepted are saved."; pass your own where the second sentence would not be true, for example
   * in a dialog with nothing to save.
   */
  children?: ReactNode
  /** Called when the person presses the retry button. Without it there is no button. */
  onRetry?: () => void
  /** Label of the retry button. Defaults to "Try Scout again". */
  retryLabel?: string
  /** Heading level for the title, so it fits the page's outline. Defaults to 3. */
  headingLevel?: StateHeadingLevel
} & Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'children'>

const defaultTitle = 'Scout is unavailable right now'
const defaultBody = 'Everything else on this page still works. Drafts you accepted are saved.'

/**
 * Shown where Scout would be when it can't be reached (board 23, Scout states). It says so, says
 * that the rest of the page works, and offers one way to try again. Pass `role="alert"` through
 * when it appears right after the person asked Scout for something.
 */
export function ScoutUnavailable({
  title = defaultTitle,
  children = defaultBody,
  onRetry,
  retryLabel = 'Try Scout again',
  headingLevel = 3,
  ...rest
}: ScoutUnavailableProps) {
  return (
    <StateBox {...rest}>
      <StateHeading level={headingLevel}>{title}</StateHeading>
      {children ? <StateText>{children}</StateText> : null}
      {onRetry ? (
        <StateActions>
          <Button variant="secondary" onClick={onRetry}>
            {retryLabel}
          </Button>
        </StateActions>
      ) : null}
    </StateBox>
  )
}
