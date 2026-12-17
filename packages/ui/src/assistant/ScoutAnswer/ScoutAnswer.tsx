import { useId } from 'react'
import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { SourceChip } from '../SourceChip/SourceChip'

export type ScoutAnswerSource = {
  label: string
  /** Link to the source. Leave out for a source that has nothing to open. */
  href?: string
}

export type ScoutAnswerProps = {
  /** The answer text. Rendered in a paragraph. */
  children: ReactNode
  /**
   * Required on purpose: every answer cites its sources or says it has none. Pass `[]` for
   * "Sources: none found".
   */
  sources: ReadonlyArray<ScoutAnswerSource>
  /** Buttons under the answer, for example the allowed alternative after a guardrail. */
  actions?: ReactNode
} & Omit<HTMLAttributes<HTMLDivElement>, 'children'>

/**
 * A group, not an article: an answer is one turn in a conversation, not a standalone
 * document, and a group with a name is enough for screen reader users to find where it
 * starts and ends.
 */
export function ScoutAnswer({ children, sources, actions, className, ...rest }: ScoutAnswerProps) {
  const sourcesId = useId()
  // A source with a blank label renders nothing, so it doesn't count as a source.
  const shown = sources.filter(
    (source) => typeof source.label === 'string' && source.label.trim() !== '',
  )
  const hasSources = shown.length > 0
  return (
    <div role="group" aria-label="Scout answer" {...rest} className={cn('flex flex-col gap-2.5', className)}>
      <p className="text-app-small leading-relaxed text-ink">{children}</p>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      {hasSources ? (
        <div className="flex flex-wrap items-center gap-2 text-app-caption">
          <span id={sourcesId} className="text-ink-soft">
            Sources:
          </span>
          <ul role="list" aria-labelledby={sourcesId} className="m-0 flex list-none flex-wrap gap-2 p-0">
            {shown.map((source, i) => (
              <li key={`${i}-${source.label}`}>
                <SourceChip label={source.label} href={source.href} />
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <span className="text-app-caption text-ink-soft">Sources: none found</span>
      )}
    </div>
  )
}
