import type { Db } from '../db/types'

/** The event that started a job, as the relay copies it into the message. */
export type JobEvent = {
  id: string
  type: string
  org_id: string | null
  subject_type: string
  subject_id: string
  occurred_at: string
}

/** One JSON line (or a short note) for the logs. Never a payload, a secret or env. */
export type JobLog = (line: string) => void

export type JobContext = {
  /** The job's own client: the secret key, acting as ('system', <job type>). */
  db: Db
  jobId: string
  /** How many times the message has been handed out, this time included. */
  attempt: number
  payload: Record<string, unknown>
  /** Null for a job started with job_enqueue. */
  event: JobEvent | null
  /** Outputs of the steps already finished, from this run or an earlier one. */
  outputs: Record<string, Record<string, unknown>>
  /**
   * Aborts when the worker's time budget runs out. Pass it to each query
   * (`.abortSignal(signal)`) and, because supabase-js returns an abort as an
   * ordinary error object, call `signal.throwIfAborted()` before throwing your
   * own error after a failed one; otherwise a job the budget cut off waits for
   * the backoff.
   */
  signal: AbortSignal
  log: JobLog
}

/**
 * One step of a job. It may run twice if the worker dies after its side effect
 * and before its checkpoint, so a step with side effects must be safe to
 * repeat (supabase/README.md, "Step idempotency"). Its output is stored as the
 * checkpoint: a JSON object, up to 64 KiB. Returning anything but an object
 * dead-letters the job.
 */
export type JobStep = {
  /** ^[a-z][a-z0-9_]{0,62}$, like the checkpoint column. Unique within the handler. */
  name: string
  run(ctx: JobContext): Promise<Record<string, unknown>>
}

export type JobHandler = {
  /** The job type, ^[a-z][a-z0-9_.:-]{0,63}$. Also the name its writes are audited under. */
  type: string
  steps: readonly JobStep[]
}

/** Throw this when retrying can't help (bad input, a row that doesn't exist): the job goes straight to the dead-letter queue. */
export class PermanentJobError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PermanentJobError'
  }
}
