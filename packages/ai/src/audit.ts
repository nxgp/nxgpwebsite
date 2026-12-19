import { newId } from './ids'

/**
 * The seam to 1.4 (core data and audit log). 1.4 has not landed, so the layer
 * codes against this interface and ships an in-memory stub. When 1.4 lands, add
 * an implementation backed by its tables and swap it in where the runtime is
 * created. No migrations live in this package.
 */

/** Who triggered an AI step. A system actor is a named job. */
export type Actor = { type: 'user'; id: string } | { type: 'system'; id: string }

/** A record an answer or prefill was built from. */
export interface CitedSource {
  /** Source kind, for example `resume_upload` or `github`. */
  kind: string
  /** Where to find it: a storage path, a username, a record id. */
  ref: string
}

/** One AI step: model, prompt version, inputs, outputs and cited sources. */
export interface AiCallRecord {
  id: string
  feature: string
  promptId: string
  promptVersion: string
  model: string
  actor: Actor
  status: 'ok' | 'error'
  /** JSON-safe description of the input. File contents are referenced, not copied. */
  input: unknown
  /** The validated output, or null when the call failed. */
  output: unknown
  sources: CitedSource[]
  usage: { inputTokens?: number; outputTokens?: number } | null
  error: string | null
  startedAt: string
  durationMs: number
}

/** What a caller supplies to write an audit entry. The sink assigns id and time. */
export interface AuditInput {
  actor: Actor
  /** For example `ai.resume_parse.prefill_suggested`. */
  action: string
  subject: { type: string; id: string } | null
  metadata: Record<string, unknown>
}

export interface AuditEntry extends AuditInput {
  id: string
  at: string
}

export interface AuditSink {
  logAiCall(record: AiCallRecord): Promise<void>
  writeAudit(entry: AuditInput): Promise<void>
}

/**
 * In-memory stand-in for 1.4. Not durable: records vanish when the process ends.
 * It refuses to run when NODE_ENV is "production" so it can never silently drop
 * records there; use the 1.4-backed sink instead.
 */
export interface InMemoryAuditSink extends AuditSink {
  readonly aiCalls: readonly AiCallRecord[]
  readonly auditEntries: readonly AuditEntry[]
}

function refuseInProduction(): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'The in-memory audit sink drops records when the process ends, so it cannot run in production. Use the sink backed by 1.4.',
    )
  }
}

export function createInMemoryAuditSink(): InMemoryAuditSink {
  refuseInProduction()
  const aiCalls: AiCallRecord[] = []
  const auditEntries: AuditEntry[] = []
  return {
    aiCalls,
    auditEntries,
    async logAiCall(record) {
      refuseInProduction()
      aiCalls.push(record)
    },
    async writeAudit(entry) {
      refuseInProduction()
      auditEntries.push({ ...entry, id: newId('aud'), at: new Date().toISOString() })
    },
  }
}
