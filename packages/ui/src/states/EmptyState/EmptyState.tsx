import type { HTMLAttributes, ReactNode } from 'react'
import { StateActions, StateBox, StateHeading, StateText } from '../StateBox/StateBox'
import type { StateHeadingLevel } from '../StateBox/StateBox'

export type EmptyStateProps = {
  /** Required. What is empty, in a few words, for example "Nothing here yet". */
  title: string
  /** The one sentence that says why it is empty and what happens next. */
  children?: ReactNode
  /** The next step, usually a `Button`. */
  primaryAction?: ReactNode
  /** An alternative next step, usually a secondary `Button`. */
  secondaryAction?: ReactNode
  /** Heading level for the title, so it fits the page's outline. Defaults to 3. */
  headingLevel?: StateHeadingLevel
} & Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'children'>

/**
 * A list or page with nothing in it yet (board 23, Empty). Say what is empty and give one next step.
 *
 * Pass the action as `primaryAction` and `secondaryAction`; the component only lays them out.
 * An action is optional only for all-clear states, where there is nothing for the person to do
 * (for example an Ops queue with no profiles waiting). Every other empty state should offer one.
 */
export function EmptyState({
  title,
  children,
  primaryAction,
  secondaryAction,
  headingLevel = 3,
  ...rest
}: EmptyStateProps) {
  if (typeof title !== 'string' || !title.trim()) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('EmptyState: title is required; rendering nothing.')
    }
    return null
  }
  const hasActions = Boolean(primaryAction || secondaryAction)
  return (
    <StateBox {...rest}>
      <StateHeading level={headingLevel}>{title}</StateHeading>
      {children ? <StateText>{children}</StateText> : null}
      {hasActions ? (
        <StateActions>
          {primaryAction}
          {secondaryAction}
        </StateActions>
      ) : null}
    </StateBox>
  )
}
