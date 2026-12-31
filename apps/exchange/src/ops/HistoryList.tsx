import { describe } from './actions'
import { formatDateTime } from './format'
import { sectionHeading } from './styles'
import type { HistoryEntry } from './types'

/** Every action on the record, newest first: what, who and when. */
export function HistoryList({ history }: { history: ReadonlyArray<HistoryEntry> }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className={sectionHeading}>History</h2>
      {history.length === 0 ? (
        <p className="m-0 text-app-small text-ink-soft">Nothing recorded yet.</p>
      ) : (
        <ol className="m-0 flex list-none flex-col gap-3 p-0">
          {[...history].reverse().map((entry) => (
            <li key={entry.id} className="border-b border-line pb-3">
              <p className="m-0 text-app-small text-ink">{describe(entry)}</p>
              {entry.action.type === 'decision' && entry.action.reason ? (
                <p className="m-0 text-app-small break-words whitespace-pre-wrap text-ink-soft">
                  Reason: {entry.action.reason}
                </p>
              ) : null}
              <p className="m-0 text-app-caption text-ink-soft">
                {entry.by.name}, <time dateTime={entry.at}>{formatDateTime(entry.at)}</time>
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
