import type { HTMLAttributes, ReactNode } from 'react'
import { StateActions, StateBox, StateHeading, StateText } from '../StateBox/StateBox'
import type { StateHeadingLevel } from '../StateBox/StateBox'

export type ErrorStateTone = 'default' | 'emphasis' | 'warn'

export type ErrorStateProps = {
  /** Required. What went wrong, in a few words, for example "We couldn't save your profile". */
  title: string
  /** The one sentence that says why and what the person can do. */
  children?: ReactNode
  /** The next step, usually a `Button`, for example "Try again". */
  primaryAction?: ReactNode
  /** An alternative next step, usually a secondary `Button`, for example "Contact vetting". */
  secondaryAction?: ReactNode
  /**
   * `default` has a line border. `emphasis` has a navy border, for an expired or revoked link.
   * `warn` has a warn fill and border, for a failed save. The title and text carry the meaning,
   * never the colour alone.
   */
  tone?: ErrorStateTone
  /**
   * Set for an error that appears after the person did something (a failed save), so screen
   * readers announce it at once (`role="alert"`). Leave it off for an error the page loads with.
   */
  live?: boolean
  /** Heading level for the title, so it fits the page's outline. Defaults to 3. */
  headingLevel?: StateHeadingLevel
} & Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'children'>

/**
 * Something went wrong (board 23, Errors). Say what happened and give one next step.
 *
 * Copy and layout only. Keeping the person's work on their device after a failed save, retrying
 * and any other behaviour belong to the app: pass the buttons that do them as `primaryAction`
 * and `secondaryAction`.
 */
export function ErrorState({
  title,
  children,
  primaryAction,
  secondaryAction,
  tone = 'default',
  live = false,
  headingLevel = 3,
  ...rest
}: ErrorStateProps) {
  if (typeof title !== 'string' || !title.trim()) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('ErrorState: title is required; rendering nothing.')
    }
    return null
  }
  const hasActions = Boolean(primaryAction || secondaryAction)
  return (
    <StateBox {...rest} tone={tone} role={live ? 'alert' : rest.role}>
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
