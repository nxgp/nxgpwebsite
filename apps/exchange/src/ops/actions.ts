// What a staff member can do to a record. Pure: the caller passes who and when (ISO), and the
// record passed in is never changed. Every change leaves a history entry.
import { statusOf } from './queue'
import type { HistoryAction, HistoryEntry, QueueConfig, QueueDecision, QueueRecord, StaffMember } from './types'

type NoteEntry = HistoryEntry & { action: Extract<HistoryAction, { type: 'note' }> }
type DecisionEntry = HistoryEntry & { action: Extract<HistoryAction, { type: 'decision' }> }

function withEntry(record: QueueRecord, action: HistoryAction, by: StaffMember, at: string): QueueRecord {
  const entry: HistoryEntry = { id: `${record.id}-h${record.history.length + 1}`, at, by, action }
  return { ...record, history: [...record.history, entry] }
}

/** Sets or clears the assignee. Returns the same record when nothing changes. */
export function assign(record: QueueRecord, to: StaffMember | null, by: StaffMember, at: string): QueueRecord {
  const from = record.assignee
  if ((from?.id ?? null) === (to?.id ?? null)) return record
  // Only one of the two can be null here, so `from` is set when `to` isn't.
  const action: HistoryAction = to ? { type: 'assigned', to, from } : { type: 'unassigned', from: from! }
  return { ...withEntry(record, action, by, at), assignee: to }
}

export function addNote(
  record: QueueRecord,
  text: string,
  by: StaffMember,
  at: string,
): { ok: true; record: QueueRecord } | { ok: false; error: 'empty' } {
  const trimmed = text.trim()
  if (trimmed === '') return { ok: false, error: 'empty' }
  return { ok: true, record: withEntry(record, { type: 'note', text: trimmed }, by, at) }
}

/** Whether a decision needs a written reason. An adverse one always does, whatever the config says. */
export function needsReason(decision: QueueDecision): boolean {
  return decision.adverse || decision.reasonRequired === true
}

/** Records one person's decision. An adverse one always needs a reason and a confirm. */
export function decide(
  queue: QueueConfig,
  record: QueueRecord,
  { decisionId, reason, confirmed }: { decisionId: string | undefined; reason: string; confirmed: boolean },
  by: StaffMember,
  at: string,
): { ok: true; record: QueueRecord } | { ok: false; error: 'closed' | 'choose' | 'reason' | 'confirm' } {
  if (!statusOf(queue, record).canDecide || decisionOf(record)) return { ok: false, error: 'closed' }
  const decision = queue.decisions.find((d) => d.id === decisionId)
  if (!decision) return { ok: false, error: 'choose' }
  const trimmed = reason.trim()
  if (needsReason(decision) && trimmed === '') return { ok: false, error: 'reason' }
  if (decision.adverse && !confirmed) return { ok: false, error: 'confirm' }

  const action: HistoryAction = {
    type: 'decision',
    decisionId: decision.id,
    label: decision.label,
    adverse: decision.adverse,
    reason: trimmed,
  }
  return { ok: true, record: { ...withEntry(record, action, by, at), status: decision.toStatus } }
}

export function notesOf(record: QueueRecord): ReadonlyArray<NoteEntry> {
  return record.history.filter((entry): entry is NoteEntry => entry.action.type === 'note')
}

export function decisionOf(record: QueueRecord): DecisionEntry | undefined {
  return record.history.find((entry): entry is DecisionEntry => entry.action.type === 'decision')
}

/** What happened, for the history list. Who and when are shown beside it. */
export function describe(entry: HistoryEntry): string {
  const { action } = entry
  switch (action.type) {
    case 'assigned':
      return action.from
        ? `Reassigned from ${action.from.name} to ${action.to.name}`
        : `Assigned to ${action.to.name}`
    case 'unassigned':
      return `Unassigned from ${action.from.name}`
    case 'note':
      return 'Added a note'
    case 'decision':
      return `Recorded a decision: ${action.label}`
  }
}
