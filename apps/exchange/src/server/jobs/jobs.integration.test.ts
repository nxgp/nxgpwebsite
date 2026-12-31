/**
 * Background jobs against the local Supabase stack: the real queue (pgmq),
 * outbox relay, checkpoints, Auth and PostgREST grants. Run with
 * `pnpm check:db` (it passes SUPABASE_TEST_* and refuses non-local URLs).
 *
 * pg_cron relays events every 30 seconds while these run, and the other
 * integration files create organizations, so the queue also holds their sample
 * jobs. So: nothing here assumes the queue is empty, every assertion is about
 * this file's own job ids, failures are injected only for those ids, and the
 * checks are on end state (the cron may or may not have relayed first).
 *
 * The API roles can't read the queue tables, so how each fact is checked:
 *  - checkpoints written: the worker's job_complete_step calls, recorded with
 *    what the database answered (no error), and the outputs sent.
 *  - message archived or dead-lettered: job_fail on its msg_id answers
 *    'missing', which it only does when the message is no longer in the live
 *    queue; plus the worker's own log line for the job (outcome).
 *  - how many times a step ran: a spy around the real handler's steps.
 */
import { createClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createJobsSupabase } from '../db/admin'
import type { Database } from '../db/database.types'
import type { Db } from '../db/types'
import { isId } from '../ids'
import { createOrganization } from '../services/organizations'
import type { RetryPolicy } from './retry'
import { sampleOrganizationDigest, SAMPLE_JOB_TYPE } from './sample-organization-digest'
import type { JobHandler } from './types'
import { runWorker, type WorkerResult } from './worker'

const url = process.env.SUPABASE_TEST_URL ?? ''
const publishableKey = process.env.SUPABASE_TEST_PUBLISHABLE_KEY ?? ''
const secretKey = process.env.SUPABASE_TEST_SECRET_KEY ?? ''

if (!url || !publishableKey || !secretKey) {
  throw new Error('Set SUPABASE_TEST_URL, SUPABASE_TEST_PUBLISHABLE_KEY and SUPABASE_TEST_SECRET_KEY, or run `pnpm check:db`.')
}
if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('Integration tests only run against the local Supabase stack.')
}

const noSession = { auth: { persistSession: false, autoRefreshToken: false } }
const testEnv = { SUPABASE_URL: url, SUPABASE_SECRET_KEY: secretKey }
// Fixtures only (users, organizations, reading events). The code under test gets createJobsSupabase clients.
const admin = createClient<Database>(url, secretKey, noSession)
// A job client for the test's own queue calls (enqueue, probes).
const probe = createJobsSupabase('test.probe', testEnv)
const run = crypto.randomUUID().slice(0, 8)
const authIds: string[] = []
const emails: string[] = []

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

type Person = { db: Db; userId: string }

/** A Db client signed in as a new Auth user linked to a new Exchange user. */
async function signedIn(label: string): Promise<Person> {
  const email = `${label}-${run}@example.test`
  const password = crypto.randomUUID()
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (created.error) throw created.error
  authIds.push(created.data.user.id)
  emails.push(email)

  // NXGP-21 will link Auth accounts to Exchange users on sign-up.
  const inserted = await admin
    .from('users')
    .insert({ auth_user_id: created.data.user.id, email, name: label })
    .select('id')
    .single()
  if (inserted.error) throw inserted.error

  const db = createClient<Database>(url, publishableKey, noSession)
  const { error } = await db.auth.signInWithPassword({ email, password })
  if (error) throw error
  return { db, userId: inserted.data.id }
}

let ana: Person
let orgCount = 0
const newOrg = (db: Db = ana.db) => createOrganization(db, { name: `Digest Co ${run} ${++orgCount}` })

beforeAll(async () => {
  ana = await signedIn('jobs-ana')
})

afterAll(async () => {
  const { data: users } = await admin.from('users').select('id').in('email', emails)
  const userIds = (users ?? []).map((u) => u.id)
  if (userIds.length > 0) {
    const { data: mems } = await admin.from('memberships').select('org_id').in('user_id', userIds)
    const orgIds = [...new Set((mems ?? []).map((m) => m.org_id))]
    if (orgIds.length > 0) await admin.from('organizations').delete().in('id', orgIds)
    await admin.from('users').delete().in('id', userIds)
  }
  for (const id of authIds) await admin.auth.admin.deleteUser(id)
})

// ---------------------------------------------------------------------------
// Test harness: a worker over real clients that records everything it does
// ---------------------------------------------------------------------------

type Call = { fn: string; args: Record<string, unknown>; at: number; errorCode: string | null; data: unknown }
type Fault = (fn: string, args: Record<string, unknown>, trace: Call[]) => boolean
type RpcResult = { data: unknown; error: { code?: string } | null }
type Seen = { jobId: string; orgId: string | null; step: string; attempt: number }

/** Wraps a client so every rpc is recorded with its answer, and a Fault can make one throw (a process dying). */
function observed(real: Db, trace: Call[], fault?: Fault): Db {
  return new Proxy(real, {
    get(target, prop) {
      if (prop === 'rpc') {
        return async (fn: string, args: Record<string, unknown> = {}, options?: unknown) => {
          if (fault?.(fn, args, trace)) throw new Error('simulated crash')
          const rpc = target.rpc as unknown as (...a: unknown[]) => PromiseLike<RpcResult>
          const result = await rpc.call(target, fn, args, options)
          trace.push({ fn, args, at: Date.now(), errorCode: result.error?.code ?? null, data: result.data })
          return result
        }
      }
      const value = Reflect.get(target, prop, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

/** The real sample handler with a spy on each step, and optionally one injected failure (once, for one job id). */
function spiedSample(seen: Seen[], failOnce?: { jobId: string; step: string }): JobHandler {
  let failed = false
  return {
    type: sampleOrganizationDigest.type,
    steps: sampleOrganizationDigest.steps.map((step) => ({
      name: step.name,
      async run(ctx) {
        const org = ctx.event?.subject_id ?? ctx.payload.organization_id
        seen.push({ jobId: ctx.jobId, orgId: typeof org === 'string' ? org : null, step: step.name, attempt: ctx.attempt })
        if (failOnce && !failed && ctx.jobId === failOnce.jobId && step.name === failOnce.step) {
          failed = true
          throw new Error('injected failure')
        }
        return step.run(ctx) // the real step
      },
    })),
  }
}

const FAST: RetryPolicy = { maxAttempts: 5, baseSeconds: 1, capSeconds: 2, jitterRatio: 0 }

type HarnessOptions = {
  policy?: RetryPolicy
  failOnce?: { jobId: string; step: string }
  extraHandlers?: JobHandler[]
  fault?: Fault
}

/** One "process": fresh clients and a fresh registry, so two harnesses are two workers. */
function harness(opts: HarnessOptions = {}) {
  const seen: Seen[] = []
  const trace: Call[] = []
  const lines: Array<Record<string, unknown>> = []
  const registry = new Map<string, JobHandler>([[SAMPLE_JOB_TYPE, spiedSample(seen, opts.failOnce)]])
  for (const h of opts.extraHandlers ?? []) registry.set(h.type, h)

  const runOnce = (): Promise<WorkerResult> =>
    runWorker({
      dbFor: (name) => observed(createJobsSupabase(name, testEnv), trace, opts.fault),
      registry,
      policy: opts.policy,
      visibilitySeconds: 30, // the database's minimum
      log: (line) => lines.push(JSON.parse(line) as Record<string, unknown>),
      random: () => 0,
    })

  /** Per-job log lines (outcome lines only), in order. */
  const outcomes = (jobId: string) => lines.filter((l) => l.job_id === jobId && 'outcome' in l)
  const jobIdsFor = (orgId: string) => [...new Set(seen.filter((s) => s.orgId === orgId).map((s) => s.jobId))]
  const stepRuns = (jobId: string, step: string) => seen.filter((s) => s.jobId === jobId && s.step === step).length
  const checkpoints = (jobId: string) =>
    trace.filter((c) => c.fn === 'job_complete_step' && c.args.p_job_id === jobId && c.errorCode === null)
  const msgIdOf = (jobId: string) => {
    for (const c of trace) {
      if (c.fn !== 'job_claim' || !Array.isArray(c.data)) continue
      const row = (c.data as Array<{ job_id: string; msg_id: number }>).find((r) => r.job_id === jobId)
      if (row) return row.msg_id
    }
    return null
  }

  /** Runs the worker repeatedly until `done()` or a deadline. Fails with the log if it never gets there. */
  async function until(done: () => boolean, what: string, maxMs = 25_000) {
    const start = Date.now()
    while (Date.now() - start < maxMs) {
      await runOnce()
      if (done()) return
      await sleep(250)
    }
    throw new Error(`gave up waiting for ${what}. Log: ${JSON.stringify(lines.slice(-20))}`)
  }
  const untilOutcome = (jobId: string, outcome: string) =>
    until(() => outcomes(jobId).some((l) => l.outcome === outcome), `${outcome} for ${jobId}`)

  /** Runs until a pass finds nothing to do. */
  async function drain(maxMs = 25_000) {
    const start = Date.now()
    while (Date.now() - start < maxMs) {
      const r = await runOnce()
      if (r.succeeded + r.retried + r.dead === 0) return
    }
    throw new Error('the queue did not drain')
  }

  return { seen, trace, lines, runOnce, outcomes, jobIdsFor, stepRuns, checkpoints, msgIdOf, until, untilOutcome, drain }
}

/** job_fail on a message answers 'missing' only if it is no longer in the live queue (archived or dead-lettered). */
async function isOutOfLiveQueue(msgId: number): Promise<boolean> {
  const { data, error } = await probe.rpc('job_fail', {
    p_msg_id: msgId,
    p_error: 'probe',
    p_retry_in_seconds: 1,
    p_give_up: false,
  })
  expect(error).toBeNull()
  return data === 'missing'
}

// ---------------------------------------------------------------------------

describe('a new organization runs the sample job end to end', () => {
  it('publishes the event, runs the three steps with checkpoints, and archives the job', async () => {
    const org = await newOrg()
    const h = harness()
    await h.until(() => h.jobIdsFor(org.id).some((id) => h.outcomes(id).length > 0), 'the org job to finish')

    // Exactly one job for the organization, started by the relay (it has an event), and it succeeded on attempt 1.
    const [jobId, ...others] = h.jobIdsFor(org.id)
    expect(others).toEqual([])
    expect(isId('job', jobId)).toBe(true)
    expect(h.outcomes(jobId!)).toEqual([
      { type: SAMPLE_JOB_TYPE, job_id: jobId, attempt: 1, outcome: 'succeeded', ms: expect.any(Number) },
    ])

    // The event is published, once.
    const { data: event, error } = await admin
      .from('domain_events')
      .select('status, attempts, published_at, type')
      .eq('type', 'organization.created')
      .eq('subject_id', org.id)
      .single()
    expect(error).toBeNull()
    expect(event).toMatchObject({ status: 'published', attempts: 1 })
    expect(event!.published_at).not.toBeNull()

    // Three checkpoints, accepted by the database, with the digest.
    const sent = h.checkpoints(jobId!).map((c) => [c.args.p_step, c.args.p_output])
    expect(sent).toEqual([
      ['load_organization', { name: org.name, kind: 'buyer' }],
      ['count_members', { members: 1 }],
      ['record_digest', { name: org.name, kind: 'buyer', members: 1 }],
    ])

    // The message is archived: job_succeed was accepted, and it is no longer in the live queue.
    const msgId = h.msgIdOf(jobId!)
    expect(msgId).not.toBeNull()
    expect(h.trace.filter((c) => c.fn === 'job_succeed' && c.args.p_msg_id === msgId && c.errorCode === null)).toHaveLength(1)
    expect(await isOutOfLiveQueue(msgId!)).toBe(true)
    // Each step ran once.
    for (const step of ['load_organization', 'count_members', 'record_digest']) expect(h.stepRuns(jobId!, step)).toBe(1)
  })
})

describe('a failed step is retried, and finished steps are not run again', () => {
  it('retries after the backoff, skipping the checkpointed step', async () => {
    const org = await newOrg()
    const enqueued = await probe.rpc('job_enqueue', { p_type: SAMPLE_JOB_TYPE, p_payload: { organization_id: org.id } })
    expect(enqueued.error).toBeNull()
    const jobId = enqueued.data as string
    expect(isId('job', jobId)).toBe(true)

    const h = harness({ policy: FAST, failOnce: { jobId, step: 'count_members' } })

    // Run 1: count_members throws. The job is retried; load_organization is checkpointed.
    await h.untilOutcome(jobId, 'retrying')
    expect(h.outcomes(jobId)[0]).toMatchObject({ attempt: 1, outcome: 'retrying' })
    expect(h.checkpoints(jobId).map((c) => c.args.p_step)).toEqual(['load_organization'])
    const failed = h.trace.find((c) => c.fn === 'job_fail' && c.args.p_msg_id === h.msgIdOf(jobId))!
    expect(failed.args).toMatchObject({
      p_error: 'Error: injected failure',
      p_retry_in_seconds: 1,
      p_give_up: false,
      p_reason: 'failed',
    })
    expect(failed.data).toBe('retrying')

    // Run 2, after the 1 s backoff.
    await sleep(1500)
    await h.untilOutcome(jobId, 'succeeded')
    expect(h.outcomes(jobId).map((l) => [l.attempt, l.outcome])).toEqual([
      [1, 'retrying'],
      [2, 'succeeded'],
    ])
    expect(h.stepRuns(jobId, 'load_organization')).toBe(1) // not run again
    expect(h.stepRuns(jobId, 'count_members')).toBe(2) // failed once, then ran
    expect(h.stepRuns(jobId, 'record_digest')).toBe(1)
    expect(h.checkpoints(jobId).map((c) => c.args.p_step)).toEqual(['load_organization', 'count_members', 'record_digest'])
    expect(h.checkpoints(jobId).at(-1)!.args.p_output).toEqual({ name: org.name, kind: 'buyer', members: 1 })
    expect(await isOutOfLiveQueue(h.msgIdOf(jobId)!)).toBe(true)
  })
})

describe('a worker that dies mid-job is replaced by a fresh one', () => {
  it('resumes after the visibility timeout from the last checkpoint', async () => {
    const org = await newOrg()
    const enqueued = await probe.rpc('job_enqueue', { p_type: SAMPLE_JOB_TYPE, p_payload: { organization_id: org.id } })
    expect(enqueued.error).toBeNull()
    const jobId = enqueued.data as string

    // Worker A "dies" after count_members ran, before its checkpoint: that
    // checkpoint and every later acknowledgement for this message throw.
    let crashed = false
    const a = harness({
      fault: (fn, args) => {
        if (fn === 'job_complete_step' && args.p_job_id === jobId && args.p_step === 'count_members') crashed = true
        if (!crashed || !['job_complete_step', 'job_succeed', 'job_fail'].includes(fn)) return false
        return args.p_job_id === jobId || (args.p_msg_id !== undefined && args.p_msg_id === a.msgIdOf(jobId))
      },
    })
    await a.until(() => a.outcomes(jobId).some((l) => l.outcome === 'ack_failed'), 'worker A to crash')
    const claimedAt = a.trace.find((c) => c.fn === 'job_claim' && JSON.stringify(c.data).includes(jobId))!.at // recorded just after the call returns, so slightly late: the wait below has room for that
    expect(a.checkpoints(jobId).map((c) => c.args.p_step)).toEqual(['load_organization']) // count_members never checkpointed
    expect(a.stepRuns(jobId, 'count_members')).toBe(1) // but its side effect happened
    expect(a.outcomes(jobId).map((l) => l.outcome)).toEqual(['ack_failed'])

    // The message stays hidden for the visibility timeout (30 s, the minimum). A new process takes over after it.
    await sleep(Math.max(0, claimedAt + 31_000 - Date.now()))
    const b = harness()
    await b.untilOutcome(jobId, 'succeeded')

    expect(b.outcomes(jobId).map((l) => [l.attempt, l.outcome])).toEqual([[2, 'succeeded']])
    expect(a.stepRuns(jobId, 'load_organization') + b.stepRuns(jobId, 'load_organization')).toBe(1)
    expect(a.stepRuns(jobId, 'count_members') + b.stepRuns(jobId, 'count_members')).toBe(2)
    expect(a.stepRuns(jobId, 'record_digest') + b.stepRuns(jobId, 'record_digest')).toBe(1)
    expect(b.checkpoints(jobId).map((c) => c.args.p_step)).toEqual(['count_members', 'record_digest'])
    expect(b.checkpoints(jobId).at(-1)!.args.p_output).toEqual({ name: org.name, kind: 'buyer', members: 1 })
    expect(await isOutOfLiveQueue(b.msgIdOf(jobId)!)).toBe(true)
  }, 90_000)
})

describe('a job that keeps failing ends in the dead-letter queue', () => {
  it('is dead after its last attempt and is never handed out again', async () => {
    const attemptsSeen: number[] = []
    const alwaysFails: JobHandler = {
      type: 'test.always_fails',
      steps: [
        {
          name: 'explode',
          async run(ctx) {
            attemptsSeen.push(ctx.attempt)
            throw new Error('this step always fails')
          },
        },
      ],
    }
    const enqueued = await probe.rpc('job_enqueue', { p_type: 'test.always_fails', p_payload: { run } })
    expect(enqueued.error).toBeNull()
    const jobId = enqueued.data as string

    const h = harness({ policy: { maxAttempts: 2, baseSeconds: 1, capSeconds: 1, jitterRatio: 0 }, extraHandlers: [alwaysFails] })
    await h.untilOutcome(jobId, 'retrying')
    await sleep(1500)
    await h.untilOutcome(jobId, 'dead')

    expect(h.outcomes(jobId).map((l) => [l.attempt, l.outcome])).toEqual([
      [1, 'retrying'],
      [2, 'dead'],
    ])
    const last = h.trace.filter((c) => c.fn === 'job_fail' && c.args.p_msg_id === h.msgIdOf(jobId)).at(-1)!
    expect(last.args).toMatchObject({ p_error: 'Error: this step always fails', p_give_up: true, p_reason: 'failed' })
    expect(last.data).toBe('dead')

    // Out of the live queue, and a claim does not return it.
    expect(await isOutOfLiveQueue(h.msgIdOf(jobId)!)).toBe(true)
    const claimed = await probe.rpc('job_claim', { p_limit: 50, p_visibility_seconds: 30, p_max_attempts: 10 })
    expect(claimed.error).toBeNull()
    const rows = claimed.data ?? []
    expect(rows.map((r) => r.job_id)).not.toContain(jobId)
    // Hand back whatever other jobs that claim took, so they are not hidden for 30 s.
    for (const r of rows) {
      await probe.rpc('job_fail', { p_msg_id: r.msg_id, p_error: 'released', p_retry_in_seconds: 1, p_give_up: false })
    }
    await h.runOnce()
    expect(attemptsSeen).toEqual([1, 2]) // and no third run
  })
})

describe('crashed jobs do not hold up the jobs behind them', () => {
  it('logs three jobs that crashed and finishes the healthy job behind them in one run', async () => {
    const ran: string[] = []
    const recording = (type: string): JobHandler => ({
      type,
      steps: [{ name: 'record', run: async (ctx) => { ran.push(ctx.jobId); return {} } }],
    })
    await harness().drain()

    const enqueue = async (type: string) => {
      const { data, error } = await probe.rpc('job_enqueue', { p_type: type, p_payload: { run } })
      expect(error).toBeNull()
      return data as string
    }
    const crashedIds = [await enqueue('test.crashes'), await enqueue('test.crashes'), await enqueue('test.crashes')]

    // Claim them and never finish, as a dying worker would. Handing them back keeps their read count at 1.
    const claimed = await probe.rpc('job_claim', { p_limit: 50, p_visibility_seconds: 30, p_max_attempts: 10 })
    expect(claimed.error).toBeNull()
    const rows = claimed.data ?? []
    for (const r of rows) {
      await probe.rpc('job_fail', { p_msg_id: r.msg_id, p_error: 'released', p_retry_in_seconds: 1, p_give_up: false })
    }
    const msgIds = crashedIds.map((id) => rows.find((r) => r.job_id === id)!.msg_id)
    await sleep(1500)
    const healthyId = await enqueue('test.after_crash')

    // One attempt allowed, so the second read of those three is one too many.
    const h = harness({
      policy: { ...FAST, maxAttempts: 1 },
      extraHandlers: [recording('test.crashes'), recording('test.after_crash')],
    })
    await h.runOnce()

    for (const id of crashedIds) {
      expect(h.outcomes(id)).toEqual([{ type: 'test.crashes', job_id: id, attempt: 1, outcome: 'crashed' }])
      expect(ran).not.toContain(id)
    }
    expect(h.outcomes(healthyId).map((l) => [l.attempt, l.outcome])).toEqual([[1, 'succeeded']])
    expect(ran).toContain(healthyId)
    for (const msgId of msgIds) expect(await isOutOfLiveQueue(msgId)).toBe(true)
  })
})

describe('the queue is closed to signed-in users and anon', () => {
  const calls: Array<[string, Record<string, unknown>]> = [
    ['job_claim', { p_limit: 1, p_visibility_seconds: 30, p_max_attempts: 5 }],
    ['job_enqueue', { p_type: SAMPLE_JOB_TYPE, p_payload: {}, p_delay_seconds: 0 }],
    ['job_relay_outbox', { p_limit: 1 }],
    ['job_complete_step', { p_job_id: 'job_00000000000000000000000000', p_step: 'x', p_output: {} }],
    ['job_succeed', { p_msg_id: 1 }],
    ['job_fail', { p_msg_id: 1, p_error: 'x', p_retry_in_seconds: 1, p_give_up: false, p_reason: 'failed' }],
  ]

  // The functions' argument types are specific; this table calls them by name.
  const call = (db: Db, fn: string, args: unknown) =>
    (db.rpc as unknown as (f: string, a: unknown) => PromiseLike<RpcResult>).call(db, fn, args)

  it.each(calls)('refuses %s for a signed-in user (42501)', async (fn, args) => {
    const { data, error } = await call(ana.db, fn, args)
    expect(error?.code).toBe('42501')
    expect(data).toBeNull()
  })

  it.each(calls)('refuses %s for anon (42501)', async (fn, args) => {
    const anon = createClient<Database>(url, publishableKey, noSession)
    const { data, error } = await call(anon, fn, args)
    expect(error?.code).toBe('42501')
    expect(data).toBeNull()
  })
})

describe('two relays at once', () => {
  it('publish each event exactly once and make exactly one job for each', async () => {
    const orgs = []
    for (let i = 0; i < 4; i++) orgs.push(await newOrg())
    const ids = orgs.map((o) => o.id)

    // Two service-role clients call the relay at the same moment. skip locked
    // keeps them off each other's events; the cron may relay some first.
    const relayA = createJobsSupabase('test.relay_a', testEnv)
    const relayB = createJobsSupabase('test.relay_b', testEnv)
    const [a, b] = await Promise.all([
      relayA.rpc('job_relay_outbox', { p_limit: 100 }),
      relayB.rpc('job_relay_outbox', { p_limit: 100 }),
    ])
    expect(a.error).toBeNull()
    expect(b.error).toBeNull()
    expect(typeof a.data).toBe('number')
    expect(typeof b.data).toBe('number')

    // Every event is published, after one successful attempt: nobody relayed it twice.
    const { data: events, error } = await admin
      .from('domain_events')
      .select('subject_id, status, attempts, published_at')
      .eq('type', 'organization.created')
      .in('subject_id', ids)
    expect(error).toBeNull()
    expect(events).toHaveLength(4)
    for (const e of events!) expect(e).toMatchObject({ status: 'published', attempts: 1 })

    // Run everything that is queued. A duplicate job would be due now too, so
    // it would run in this drain under a second job id for the same organization.
    const h = harness()
    await h.until(
      () => ids.every((id) => h.jobIdsFor(id).some((jobId) => h.outcomes(jobId).length > 0)),
      'every organization to have a finished job',
    )
    await h.drain()
    for (const id of ids) {
      const jobIds = h.jobIdsFor(id)
      expect(jobIds, `jobs for ${id}`).toHaveLength(1)
      expect(h.outcomes(jobIds[0]!).map((l) => l.outcome)).toEqual(['succeeded'])
    }
  })
})
