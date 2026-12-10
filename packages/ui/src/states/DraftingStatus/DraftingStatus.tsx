import type { HTMLAttributes, ReactNode } from 'react'
import { LiveMessage } from '../StateBox/LiveMessage'
import { StateBox, StateHeading, StateText } from '../StateBox/StateBox'
import type { StateHeadingLevel } from '../StateBox/StateBox'

export type DraftingStatusProps = {
  /** Required. What is being drafted, for example "Turning your description into requirements". */
  title: string
  /** The sentence under the title. Defaults to the line from the design. */
  children?: ReactNode
  /**
   * 0 to 100. Give it only when the caller really knows how far along the work is: the bar is
   * then a `role="progressbar"`. Without it there is no bar, because a made-up one would mislead.
   */
  progress?: number
  /** Heading level for the title, so it fits the page's outline. Defaults to 3. */
  headingLevel?: StateHeadingLevel
} & Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'children'>

const defaultText = "You'll check every field before anything is sent."

/**
 * Joins the title and a plain-text sentence into one announcement. A period goes after the
 * title only when it does not already end in one of . … ? !, and an empty sentence is skipped.
 */
function buildAnnouncement(title: string, children: ReactNode): string {
  const head = title.trim()
  if (typeof children !== 'string' || !children.trim()) return head
  return `${/[.…?!]$/.test(head) ? head : `${head}.`} ${children.trim()}`
}

/**
 * The message shown while Scout turns a description into a draft (board 23, Loading). It says
 * what is happening and that the person checks the result before anything is sent.
 * A hidden status announces the title (and the sentence, when it is plain text) once the
 * message appears; the box itself is not a live region. Progress changes are not announced.
 */
export function DraftingStatus({
  title,
  children = defaultText,
  progress,
  headingLevel = 3,
  ...rest
}: DraftingStatusProps) {
  if (typeof title !== 'string' || !title.trim()) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('DraftingStatus: title is required; rendering nothing.')
    }
    return null
  }
  const hasProgress = typeof progress === 'number' && Number.isFinite(progress)
  const value = hasProgress ? Math.min(100, Math.max(0, progress)) : 0
  const announcement = buildAnnouncement(title, children)
  return (
    <StateBox {...rest}>
      <LiveMessage text={announcement} />
      <StateHeading level={headingLevel}>{title}</StateHeading>
      {children ? <StateText>{children}</StateText> : null}
      {hasProgress ? (
        <div
          role="progressbar"
          aria-label={title}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={value}
          className="relative h-1.5 bg-line"
        >
          {/* The width is the only inline style: it is data, not a colour. */}
          <div className="absolute inset-y-0 left-0 bg-accent" style={{ width: `${value}%` }} />
        </div>
      ) : null}
    </StateBox>
  )
}
