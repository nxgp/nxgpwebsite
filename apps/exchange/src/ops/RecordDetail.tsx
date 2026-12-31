import { Table } from '@nxgp/ui/layout/Table'
import { AISummary } from './AISummary'
import { AssignPanel } from './AssignPanel'
import { DecisionPanel } from './DecisionPanel'
import type { OnDecide } from './DecisionPanel'
import { HistoryList } from './HistoryList'
import { NotesPanel } from './NotesPanel'
import { sectionHeading } from './styles'
import type { Evidence, QueueConfig, QueueRecord, StaffMember } from './types'

/** `count` goes up each time, so the same words twice in a row are announced twice. */
export type Message = { text: string; count: number }

type Props = {
  queue: QueueConfig
  record: QueueRecord
  me: StaffMember
  staff: ReadonlyArray<StaffMember>
  /** The result of the last action, announced to screen readers. */
  message: Message | undefined
  onAssign: (to: StaffMember | null) => void
  onNote: (text: string) => boolean
  onDecide: OnDecide
}

function EvidenceTable({ evidence }: { evidence: ReadonlyArray<Evidence> }) {
  if (evidence.length === 0) return <p className="m-0 text-app-small text-ink-soft">No evidence yet.</p>
  return (
    <Table
      caption="Evidence"
      captionHidden
      columns={[
        { key: 'title', header: 'Item', rowHeader: true },
        { key: 'result', header: 'Result' },
        { key: 'detail', header: 'Notes' },
        { key: 'source', header: 'Source' },
      ]}
      rows={evidence}
      getRowKey={(row) => row.id}
    />
  )
}

/** A record, top to bottom in reading order; two columns from lg. */
export function RecordDetail({ queue, record, me, staff, message, onAssign, onNote, onDecide }: Props) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {/* Always mounted, so a new message is announced. */}
      <p role="status" className="m-0 text-app-small text-navy empty:sr-only">
        {message ? <span key={message.count}>{message.text}</span> : null}
      </p>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">
          <section className="flex flex-col gap-3">
            <h2 className={sectionHeading}>Summary</h2>
            <dl className="m-0 grid grid-cols-1 gap-3 sm:grid-cols-3">
              {queue.summary.map(({ field, label }) => (
                <div key={field} className="min-w-0">
                  <dt className="text-app-caption text-ink-soft">{label}</dt>
                  <dd className="m-0 text-app-small text-ink">{record.fields[field] ?? 'Not given'}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="flex min-w-0 flex-col gap-3">
            <h2 className={sectionHeading}>Evidence</h2>
            <EvidenceTable evidence={record.evidence} />
          </section>
          <AISummary text={record.aiSummary} />
          <DecisionPanel queue={queue} record={record} me={me} onDecide={onDecide} />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <AssignPanel record={record} staff={staff} onAssign={onAssign} />
          <NotesPanel record={record} onNote={onNote} />
          <HistoryList history={record.history} />
        </div>
      </div>
    </div>
  )
}
