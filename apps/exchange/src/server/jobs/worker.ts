import 'server-only'
import type { Json } from '../db/database.types'
import type { Db } from '../db/types'
import { isId } from '../ids'
import { JOB_HANDLERS } from './registry'
import { backoffSeconds, DEFAULT_RETRY_POLICY, shouldGiveUp, type RetryPolicy } from './retry'
import { PermanentJobError, type JobContext, type JobEvent, type JobHandler, type JobLog } from './types'

export type WorkerOptions = {
  /** A client for the named job. The worker's own queue calls use 'jobs.worker'; a job's steps use its type. */
  dbFor: (jobName: string) => Db
  registry?: ReadonlyMap<string, JobHandler>
  policy?: RetryPolicy
  /** Stop claiming new jobs after this long, and abort running steps' signal. */
  budgetMs?: number
  /** Don't claim a job with less than this much of the budget left, so one is rarely started near the end. */
  claimReserveMs?: number
  maxJobs?: number
  /** How long a claimed job stays hidden from other workers (the database clamps it to 30..900). */
  visibilitySeconds?: number
  now?: () => number
  log?: JobLog
  random?: () => number
}

export type WorkerResult = { relayed: number; succeeded: number; retried: number; dead: number }

type Outcome = 'succeeded' | 'retrying' | 'dead' | 'missing' | 'ack_failed'
type Reason = 'failed' | 'permanent' | 'unknown_type' | 'invalid'
type Ack<T> = { ok: true; data: T } | { ok: false; code?: string }

// ^[a-z][a-z0-9_]{0,62}$, like the checkpoint column.
const STEP_NAME = /^[a-z][a-z0-9_]{0,62}$/
// As job_enqueue checks it.
const JOB_TYPE = /^[a-z][a-z0-9_.:-]{0,63}$/

/** A job that can never succeed on a retry (a step that returns no object, a checkpoint the database refuses): dead-lettered as 'invalid'. */
class InvalidJobError extends Error {
  override name = 'InvalidJobError'
}

/** A step left to start when the run's time budget ran out. */
class BudgetSpentError extends Error {
  override name = 'BudgetSpentError'
}

/**
 * Whether the budget is why the job failed: a step was left to start, or the
 * signal's own abort came back. Anything else that fails late is an ordinary
 * failure. TimeoutError doesn't count, as it may be a handler's own timeout.
 */
function causedByBudget(error: unknown, signal: AbortSignal): boolean {
  if (error instanceof BudgetSpentError) return true
  if (!signal.aborted) return false
  // Read the name off the object: a DOMException isn't an Error everywhere.
  return error === signal.reason || (typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError')
}

type Message = {
  msgId: number
  attempt: number
  jobId: string
  type: string
  payload: Record<string, unknown>
  event: JobEvent | null
  completed: Record<string, Record<string, unknown>>
}

const MAX_ERROR_LENGTH = 500

// A job aborted because the budget ran out did nothing wrong, so it comes back
// soon rather than after the exponential backoff. It still counts as an attempt
// (read_ct), so a job that can never finish inside the budget is dead-lettered.
const BUDGET_RETRY_SECONDS = 5
const DEFAULT_CLAIM_RESERVE_MS = 3_000

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** `Name: message`, cut short, with no stack and no payload. */
function describeError(error: unknown): string {
  const name = error instanceof Error ? error.name : 'Error'
  const message = error instanceof Error ? error.message : 'a non-error value was thrown'
  // Postgres refuses NUL and half a surrogate pair (which the cut can leave), and
  // either would leave the job unacknowledged. With the u flag, \p{Surrogate}
  // matches only an unpaired half.
  return `${name}: ${message}`.replaceAll('\u0000', '').slice(0, MAX_ERROR_LENGTH).replace(/\p{Surrogate}/gu, '\uFFFD')
}

/** The claimed row as a Message, or null if it is not shaped like one the database produces. */
function parseMessage(row: unknown): Message | null {
  if (!isObject(row)) return null
  const { msg_id, attempt, job_id, type, payload, event, completed_steps } = row
  if (typeof msg_id !== 'number' || !Number.isSafeInteger(msg_id)) return null
  if (typeof attempt !== 'number' || !Number.isSafeInteger(attempt) || attempt < 1) return null
  if (!isId('job', job_id) || typeof type !== 'string' || type === '') return null
  if (!isObject(payload)) return null
  if (event !== null && event !== undefined && !isObject(event)) return null
  if (completed_steps !== null && completed_steps !== undefined && !isObject(completed_steps)) return null

  const completed: Message['completed'] = {}
  for (const [step, output] of Object.entries(completed_steps ?? {})) {
    completed[step] = isObject(output) ? output : {}
  }
  return {
    msgId: msg_id,
    attempt,
    jobId: job_id,
    type,
    payload,
    event: (event ?? null) as JobEvent | null,
    completed,
  }
}

/**
 * One worker run: publish due events, then claim jobs one at a time and run
 * them until a claim returns no rows, `maxJobs` is reached or less than
 * `claimReserveMs` of the time budget is left. Claiming one at a time means
 * nothing is claimed and left waiting behind a slow job. A job cut off by the
 * budget is retried in 5 s.
 *
 * A claim can also return crashed jobs, which the database has already
 * dead-lettered: each is logged and counted as dead, not run or acknowledged,
 * and doesn't count towards `maxJobs`.
 *
 * Every job step is checkpointed, so a retried job skips what finished. If an
 * acknowledgement (checkpoint, success, failure) can't be sent, the worker logs
 * it and moves on: the message reappears after its visibility timeout, the same
 * path as a crash. Returns counts only; logs one JSON line per job and never a
 * payload or an environment value.
 */
export async function runWorker(opts: WorkerOptions): Promise<WorkerResult> {
  const {
    dbFor,
    registry = JOB_HANDLERS,
    policy = DEFAULT_RETRY_POLICY,
    budgetMs = 45_000,
    claimReserveMs = DEFAULT_CLAIM_RESERVE_MS,
    maxJobs = 25,
    visibilitySeconds = 120,
    now = Date.now,
    log = (line: string) => console.log(line),
    random = Math.random,
  } = opts

  const queue = dbFor('jobs.worker')
  const deadline = now() + budgetMs
  const budget = new AbortController()
  const timer = setTimeout(() => budget.abort(), Math.max(0, budgetMs))
  const result: WorkerResult = { relayed: 0, succeeded: 0, retried: 0, dead: 0 }

  const note = (fields: Record<string, unknown>) => log(JSON.stringify(fields))

  /** Runs an acknowledgement. An error or a throw is logged, never raised: the message just comes back later. */
  async function ack<T>(
    what: string,
    jobId: string | null,
    call: () => PromiseLike<{ data: T | null; error: { code?: string } | null }>,
  ): Promise<Ack<T | null>> {
    try {
      const { data, error } = await call()
      if (error) {
        note({ warn: `${what} failed`, job_id: jobId, code: error.code ?? null })
        return { ok: false, code: error.code }
      }
      return { ok: true, data }
    } catch (e) {
      note({ warn: `${what} threw`, job_id: jobId, error: e instanceof Error ? e.name : 'Error' })
      return { ok: false }
    }
  }

  async function fail(
    msg: { msgId: number; jobId: string | null },
    error: unknown,
    giveUp: boolean,
    reason: Reason,
    retryInSeconds: number,
  ): Promise<Outcome> {
    const res = await ack('job_fail', msg.jobId, () =>
      queue.rpc('job_fail', {
        p_msg_id: msg.msgId,
        p_error: describeError(error),
        p_retry_in_seconds: retryInSeconds,
        p_give_up: giveUp,
        p_reason: reason,
      }),
    )
    if (!res.ok) return 'ack_failed'
    return res.data === 'dead' ? 'dead' : res.data === 'retrying' ? 'retrying' : 'missing'
  }

  /** Runs the handler's steps that have no checkpoint, then archives the message. */
  async function runSteps(msg: Message, handler: JobHandler): Promise<Outcome> {
    const ctx: JobContext = {
      db: dbFor(handler.type),
      jobId: msg.jobId,
      attempt: msg.attempt,
      payload: msg.payload,
      event: msg.event,
      outputs: { ...msg.completed },
      signal: budget.signal,
      log,
    }
    for (const step of handler.steps) {
      if (Object.hasOwn(msg.completed, step.name)) continue
      if (budget.signal.aborted) throw new BudgetSpentError('worker time budget spent')
      const output = await step.run(ctx)
      if (!isObject(output)) throw new InvalidJobError(`step ${step.name} did not return an object`)
      ctx.outputs[step.name] = output
      const saved = await ack('job_complete_step', msg.jobId, () =>
        queue.rpc('job_complete_step', { p_job_id: msg.jobId, p_step: step.name, p_output: output as Json }),
      )
      if (!saved.ok) {
        // Class 22 (bad data) and 23 (constraint) errors, like a step name or an
        // output the checkpoint refuses, repeat on every retry: dead-letter now.
        if (saved.code?.startsWith('22') || saved.code?.startsWith('23')) {
          throw new InvalidJobError(`the checkpoint for step ${step.name} was refused (${saved.code})`)
        }
        return 'ack_failed'
      }
    }
    const done = await ack('job_succeed', msg.jobId, () => queue.rpc('job_succeed', { p_msg_id: msg.msgId }))
    return done.ok ? 'succeeded' : 'ack_failed'
  }

  /** A claimed row that isn't shaped like a job: dead-letter it if it can be acknowledged at all. */
  async function rejectMalformed(row: unknown): Promise<Outcome> {
    const msgId = isObject(row) ? row.msg_id : undefined
    if (typeof msgId !== 'number' || !Number.isSafeInteger(msgId)) {
      return 'ack_failed' // nothing to acknowledge; it comes back until a claim dead-letters it as crashed
    }
    return fail({ msgId, jobId: null }, new Error('malformed job message'), true, 'invalid', 1)
  }

  async function runMessage(msg: Message): Promise<Outcome> {
    const handler = registry.get(msg.type)
    if (!handler) return fail(msg, new Error(`no handler for job type ${msg.type}`), true, 'unknown_type', 1)
    if (handler.steps.some((step) => !STEP_NAME.test(step.name))) {
      return fail(msg, new Error(`handler for job type ${msg.type} has an invalid step name`), true, 'invalid', 1)
    }
    // Checkpoints are per step name, so a second step of a name would share the first one's.
    if (new Set(handler.steps.map((step) => step.name)).size !== handler.steps.length) {
      return fail(msg, new Error(`handler for job type ${msg.type} has two steps with the same name`), true, 'invalid', 1)
    }
    try {
      return await runSteps(msg, handler)
    } catch (error) {
      if (error instanceof InvalidJobError) return fail(msg, error, true, 'invalid', 1)
      if (error instanceof PermanentJobError) return fail(msg, error, true, 'permanent', 1)
      if (shouldGiveUp(msg.attempt, policy)) return fail(msg, error, true, 'failed', 1)
      if (causedByBudget(error, budget.signal)) return fail(msg, error, false, 'failed', BUDGET_RETRY_SECONDS)
      return fail(msg, error, false, 'failed', backoffSeconds(msg.attempt, policy, random))
    }
  }

  async function handle(row: unknown): Promise<void> {
    const started = now()
    const msg = parseMessage(row)
    const outcome = msg ? await runMessage(msg) : await rejectMalformed(row)
    note({ type: msg?.type ?? null, job_id: msg?.jobId ?? null, attempt: msg?.attempt ?? null, outcome, ms: now() - started })
    count(outcome)
  }

  /**
   * A job the claim dead-lettered because the worker died every time. The
   * message may hold anything, so only well-formed values are logged.
   */
  function noteCrashed({ type, job_id, attempt }: Record<string, unknown>): void {
    note({
      type: typeof type === 'string' && JOB_TYPE.test(type) ? type : null,
      job_id: isId('job', job_id) ? job_id : null,
      attempt: Number.isSafeInteger(attempt) ? attempt : null,
      outcome: 'crashed',
    })
    result.dead++
  }

  function count(outcome: Outcome): void {
    if (outcome === 'succeeded') result.succeeded++
    else if (outcome === 'retrying') result.retried++
    else if (outcome === 'dead') result.dead++
  }

  try {
    // Publish due events first, so a kick processes fresh work straight away.
    // A relay failure is not fatal: the cron relays again, and claiming still works.
    const relayed = await ack('job_relay_outbox', null, () => queue.rpc('job_relay_outbox', { p_limit: 100 }))
    if (relayed.ok && typeof relayed.data === 'number') result.relayed = relayed.data

    let ran = 0
    while (ran < maxJobs) {
      const left = deadline - now()
      if (left <= 0 || left < claimReserveMs) break
      const { data, error } = await queue.rpc('job_claim', {
        p_limit: 1,
        p_visibility_seconds: visibilitySeconds,
        p_max_attempts: policy.maxAttempts,
      })
      if (error) {
        // The route logs only the error's name, so the code is noted here.
        note({ warn: 'job_claim failed', code: error.code ?? null })
        throw new Error(`job_claim failed (${error.code})`)
      }
      const rows: unknown[] = Array.isArray(data) ? data : []
      if (rows.length === 0) break
      for (const row of rows) {
        if (isObject(row) && row.crashed === true) {
          noteCrashed(row)
        } else {
          await handle(row)
          ran++
        }
      }
    }
  } finally {
    clearTimeout(timer)
  }
  return result
}
