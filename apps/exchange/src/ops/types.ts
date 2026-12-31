// The shapes behind an Nx Ops review queue (NXGP-22): a queue is described by config, and its
// records come from a source, so another queue needs no new layout.
import type { Status } from '@nxgp/ui/basic/StatusPill'

export type StaffMember = { id: string; name: string }

export type QueueStatus = { id: string; label: string; tone: Status; /** A decision can be recorded from this status. */ canDecide: boolean }

/** One table column, in the order the config lists them. */
export type QueueColumn =
  | { show: 'record'; header: string } // the record's title, linking to it; every queue needs exactly one
  | { show: 'status'; header: string }
  | { show: 'assignee'; header: string }
  | { show: 'received'; header: string }
  | { show: 'field'; field: string; header: string }

/** A filter the list offers, with its visible label. */
export type QueueFilterControl = { by: 'status' | 'assignee'; label: string }

/** A choice a person can record on a record. */
export type QueueDecision = {
  id: string
  label: string
  /** Goes against the person. Always needs a written reason and a confirm step; config can't turn that off. */
  adverse: boolean
  /** Also ask for a reason when the decision isn't adverse. */
  reasonRequired?: boolean
  /** The status the record moves to. */
  toStatus: string
}

/** Plain data, no functions, so a server page can hand it to client components. */
export type QueueConfig = {
  id: string
  label: string
  noun: { one: string; many: string }
  /** Without the /exchange basePath: next/link adds it. A record is at `${paths.records}/${record.id}`. */
  paths: { list: string; records: string }
  statuses: ReadonlyArray<QueueStatus>
  columns: ReadonlyArray<QueueColumn>
  filters: ReadonlyArray<QueueFilterControl>
  /** The record fields shown at the top of a record, with their labels. */
  summary: ReadonlyArray<{ field: string; label: string }>
  decisions: ReadonlyArray<QueueDecision>
  /** Shown beside the decision form and beside a recorded decision, for example that it isn't final. */
  decisionNote?: string
}

/** One piece of evidence on a record, and where it came from. */
export type Evidence = { id: string; title: string; result: string; detail: string; source: string }

/** Something a staff member did to a record. */
export type HistoryAction =
  | { type: 'assigned'; to: StaffMember; from: StaffMember | null }
  | { type: 'unassigned'; from: StaffMember }
  | { type: 'note'; text: string }
  | { type: 'decision'; decisionId: string; label: string; adverse: boolean; reason: string }

/** Who did what, and when. `by` is always a staff member: there is no automated actor. */
export type HistoryEntry = { id: string; at: string; by: StaffMember; action: HistoryAction }

/** One item waiting in a queue. */
export type QueueRecord = {
  id: string
  title: string
  subtitle: string
  status: string
  assignee: StaffMember | null
  receivedAt: string // ISO with zone
  fields: Readonly<Record<string, string>>
  evidence: ReadonlyArray<Evidence>
  aiSummary?: string // static sample text
  history: ReadonlyArray<HistoryEntry> // oldest first; notes and the decision are read from here
}

/** Where queues get their data. The sample source stands in until Supabase replaces it. */
export type OpsSource = {
  me(): Promise<StaffMember>
  staff(): Promise<ReadonlyArray<StaffMember>>
  records(queueId: string): Promise<ReadonlyArray<QueueRecord>>
  record(queueId: string, recordId: string): Promise<QueueRecord | undefined>
}

/** The list's current filter. `status` is 'all' or a status id; `assignee` is 'all', 'unassigned' or a staff id. */
export type QueueFilter = { status: string; assignee: string }
