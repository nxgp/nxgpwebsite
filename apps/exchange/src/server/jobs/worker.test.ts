import { describe, expect, it, vi } from 'vitest'
import type { Db } from '../db/types'
import { DEFAULT_RETRY_POLICY, type RetryPolicy } from './retry'
import { PermanentJobError, type JobContext, type JobHandler } from './types'
import { runWorker } from './worker'

const JOB_A = 'job_0000000000000000000000000A'
const JOB_B = 'job_0000000000000000000000000B'
const JOB_C = 'job_0000000000000000000000000C'

type Row = Record<string, unknown>
const row = (msg_id: number, job_id: string, overrides: Row = {}): Row => ({
  msg_id,
  attempt: 1,
  job_id,
  type: 'test.job',
  payload: { n: msg_id },
  event: null,
  completed_steps: {},
  crashed: false,
  ...overrides,
})
/** As job_claim returns a job it has dead-lettered because the worker died every time. */
const crashedRow = (msg_id: number, job_id: string, overrides: Row = {}): Row =>
  row(msg_id, job_id, { attempt: 5, payload: null, crashed: true, ...overrides })

type AckFault = (name: string, args: Record<string, unknown>) => 'error' | 'throw' | { code: string } | undefined

/** A stand-in for the queue API: each claim hands out the next row, or the next array of rows, and every call is recorded. */
function fakeQueue(rows: Array<Row | Row[]>, opts: { fault?: AckFault; relayed?: number; claimError?: boolean; relayError?: boolean } = {}) {
  const pending = [...rows]
  const calls: Array<{ name: string; args: Record<string, unknown> }> = []
  const dbNames: string[] = []
  const rpc = vi.fn(async (name: string, args: Record<string, unknown> = {}) => {
    calls.push({ name, args })
    const fault = opts.fault?.(name, args)
    if (fault === 'throw') throw new Error('network down')
    if (typeof fault === 'object') return { data: null, error: { code: fault.code, message: 'secret-looking detail' } }
    if (fault === 'error') return { data: null, error: { code: 'XX000', message: 'secret-looking detail' } }
    switch (name) {
      case 'job_relay_outbox':
        return opts.relayError
          ? { data: null, error: { code: '08006' } }
          : { data: opts.relayed ?? 0, error: null }
      case 'job_claim': {
        if (opts.claimError) return { data: null, error: { code: '08006' } }
        const next = pending.shift()
        return { data: next ? [next].flat() : [], error: null }
      }
      case 'job_fail':
        return { data: args.p_give_up ? 'dead' : 'retrying', error: null }
      default:
        return { data: null, error: null }
    }
  })
  const dbFor = (jobName: string) => {
    dbNames.push(jobName)
    return { rpc } as unknown as Db
  }
  const named = (n: string) => calls.filter((c) => c.name === n)
  return { dbFor, rpc, calls, dbNames, named, remaining: () => pending.length }
}

const fast: RetryPolicy = { maxAttempts: 3, baseSeconds: 10, capSeconds: 100, jitterRatio: 0 }
const noRandom = () => 0

function handler(steps: Array<[string, (ctx: JobContext) => Promise<Record<string, unknown>> | Record<string, unknown>]>): JobHandler {
  return { type: 'test.job', steps: steps.map(([name, run]) => ({ name, run: async (ctx) => run(ctx) })) }
}
const registryOf = (h: JobHandler) => new Map([[h.type, h]])

describe('runWorker: the happy path', () => {
  it('relays first, then claims one job at a time with the policy limits, until the queue is empty', async () => {
    const q = fakeQueue([row(1, JOB_A), row(2, JOB_B)], { relayed: 3 })
    const log = vi.fn()
    const result = await runWorker({
      dbFor: q.dbFor,
      registry: registryOf(handler([['one', () => ({ ok: 1 })]])),
      policy: fast,
      visibilitySeconds: 77,
      log,
      random: noRandom,
    })

    expect(result).toEqual({ relayed: 3, succeeded: 2, retried: 0, dead: 0 })
    expect(q.calls[0]).toEqual({ name: 'job_relay_outbox', args: { p_limit: 100 } })
    const claims = q.named('job_claim')
    expect(claims).toHaveLength(3) // two jobs, then the empty answer
    for (const c of claims) expect(c.args).toEqual({ p_limit: 1, p_visibility_seconds: 77, p_max_attempts: 3 })
    expect(q.named('job_succeed').map((c) => c.args.p_msg_id)).toEqual([1, 2])
  })

  it('runs the steps in order, passes outputs on, and checkpoints each one', async () => {
    const seen: string[] = []
    const h = handler([
      ['first', async () => { seen.push('first'); return { a: 1 } }],
      ['second', async (ctx) => { seen.push('second'); return { b: (ctx.outputs.first!.a as number) + 1 } }],
      ['third', async (ctx) => { seen.push('third'); return { sum: (ctx.outputs.first!.a as number) + (ctx.outputs.second!.b as number) } }],
    ])
    const q = fakeQueue([row(1, JOB_A, { attempt: 1 })])
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log: vi.fn() })

    expect(result.succeeded).toBe(1)
    expect(seen).toEqual(['first', 'second', 'third'])
    expect(q.named('job_complete_step').map((c) => c.args)).toEqual([
      { p_job_id: JOB_A, p_step: 'first', p_output: { a: 1 } },
      { p_job_id: JOB_A, p_step: 'second', p_output: { b: 2 } },
      { p_job_id: JOB_A, p_step: 'third', p_output: { sum: 3 } },
    ])
    // Each checkpoint comes before the next step, and the success after all of them.
    const order = q.calls.map((c) => c.name).filter((n) => n.startsWith('job_c') && n !== 'job_claim' || n === 'job_succeed')
    expect(order).toEqual(['job_complete_step', 'job_complete_step', 'job_complete_step', 'job_succeed'])
  })

  it('skips steps that have a checkpoint and hands their stored outputs to the later steps', async () => {
    const ran: string[] = []
    const h = handler([
      ['first', async () => { ran.push('first'); return { a: 1 } }],
      ['second', async (ctx) => { ran.push('second'); return { got: ctx.outputs.first } }],
    ])
    const q = fakeQueue([row(1, JOB_A, { attempt: 2, completed_steps: { first: { a: 'stored' } } })])
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log: vi.fn() })

    expect(result.succeeded).toBe(1)
    expect(ran).toEqual(['second'])
    expect(q.named('job_complete_step').map((c) => c.args)).toEqual([
      { p_job_id: JOB_A, p_step: 'second', p_output: { got: { a: 'stored' } } },
    ])
  })

  it('gives the handler a context with the job, its attempt, payload, event and a db named after the job type', async () => {
    const event = { id: 'evt_1', type: 'organization.created', org_id: 'org_1', subject_type: 'organization', subject_id: 'org_1', occurred_at: 'x' }
    let seen: JobContext | undefined
    const q = fakeQueue([row(7, JOB_A, { attempt: 3, payload: { p: 1 }, event })])
    await runWorker({
      dbFor: q.dbFor,
      registry: registryOf(handler([['only', async (ctx) => { seen = ctx; return {} }]])),
      policy: { ...fast, maxAttempts: 5 },
      log: vi.fn(),
    })
    expect(seen).toMatchObject({ jobId: JOB_A, attempt: 3, payload: { p: 1 }, event, outputs: {} })
    expect(seen!.signal.aborted).toBe(false)
    expect(q.dbNames).toEqual(['jobs.worker', 'test.job'])
  })

  it('runs a job with no steps to success', async () => {
    const q = fakeQueue([row(1, JOB_A)])
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf({ type: 'test.job', steps: [] }), policy: fast, log: vi.fn() })
    expect(result.succeeded).toBe(1)
    expect(q.named('job_succeed')).toHaveLength(1)
  })
})

describe('runWorker: failures', () => {
  it('retries a throwing step with the policy delay and a short error with no stack', async () => {
    const h = handler([['boom', async () => { throw new TypeError('the step broke') }]])
    const q = fakeQueue([row(1, JOB_A, { attempt: 2 })])
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log: vi.fn(), random: noRandom })

    expect(result).toEqual({ relayed: 0, succeeded: 0, retried: 1, dead: 0 })
    expect(q.named('job_fail')).toEqual([
      { name: 'job_fail', args: { p_msg_id: 1, p_error: 'TypeError: the step broke', p_retry_in_seconds: 20, p_give_up: false, p_reason: 'failed' } },
    ])
    expect(q.named('job_succeed')).toHaveLength(0)
  })

  it('gives up with reason failed when the attempt is the last one', async () => {
    const h = handler([['boom', async () => { throw new Error('still broken') }]])
    const q = fakeQueue([row(1, JOB_A, { attempt: 3 })])
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log: vi.fn() })

    expect(result).toEqual({ relayed: 0, succeeded: 0, retried: 0, dead: 1 })
    expect(q.named('job_fail')[0]!.args).toMatchObject({ p_give_up: true, p_reason: 'failed', p_error: 'Error: still broken' })
  })

  it('uses the default policy: 30 s after the first failure, dead on the fifth', async () => {
    const h = handler([['boom', async () => { throw new Error('x') }]])
    const q = fakeQueue([row(1, JOB_A, { attempt: 1 }), row(2, JOB_B, { attempt: 4 }), row(3, JOB_C, { attempt: 5 })])
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(h), log: vi.fn(), random: noRandom })
    expect(result).toEqual({ relayed: 0, succeeded: 0, retried: 2, dead: 1 })
    expect(q.named('job_fail').map((c) => [c.args.p_retry_in_seconds, c.args.p_give_up])).toEqual([
      [30, false],
      [240, false],
      [1, true],
    ])
  })

  it('gives up at once on a PermanentJobError, at any attempt', async () => {
    const h = handler([['bad', async () => { throw new PermanentJobError('organization not found') }]])
    const q = fakeQueue([row(1, JOB_A, { attempt: 1 })])
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log: vi.fn() })

    expect(result.dead).toBe(1)
    expect(q.named('job_fail')[0]!.args).toMatchObject({
      p_give_up: true,
      p_reason: 'permanent',
      p_error: 'PermanentJobError: organization not found',
    })
  })

  it('dead-letters an unknown job type without running anything', async () => {
    const q = fakeQueue([row(1, JOB_A, { type: 'nobody.handles_this' })])
    const result = await runWorker({ dbFor: q.dbFor, registry: new Map(), policy: fast, log: vi.fn() })

    expect(result).toEqual({ relayed: 0, succeeded: 0, retried: 0, dead: 1 })
    expect(q.named('job_fail')[0]!.args).toMatchObject({ p_give_up: true, p_reason: 'unknown_type', p_msg_id: 1 })
    expect(q.dbNames).toEqual(['jobs.worker']) // no job client was made
  })

  it.each([
    ['no job id', { job_id: null }],
    ['a job id of the wrong shape', { job_id: 'not-a-job-id' }],
    ['no type', { type: null }],
    ['a blank type', { type: '' }],
    ['a payload that is not an object', { payload: 'text' }],
    ['a null payload', { payload: null }],
    ['an array payload', { payload: [1] }],
    ['an event that is not an object', { event: 'x' }],
    ['completed steps that are not an object', { completed_steps: [] }],
    ['no attempt', { attempt: undefined }],
  ])('dead-letters a malformed message (%s) as invalid', async (_label, overrides) => {
    const ran = vi.fn(async () => ({}))
    const q = fakeQueue([row(9, JOB_A, overrides)])
    const result = await runWorker({
      dbFor: q.dbFor,
      registry: registryOf(handler([['x', ran]])),
      policy: fast,
      log: vi.fn(),
    })
    expect(result).toEqual({ relayed: 0, succeeded: 0, retried: 0, dead: 1 })
    expect(ran).not.toHaveBeenCalled()
    expect(q.named('job_fail')[0]!.args).toMatchObject({ p_msg_id: 9, p_give_up: true, p_reason: 'invalid' })
  })

  it.each(['22001', '22023', '23514'])(
    'dead-letters at once as invalid when the checkpoint is refused for good (code %s), and runs no later step',
    async (code) => {
      const second = vi.fn(async () => ({}))
      const h = handler([['one', () => ({})], ['two', second]])
      const q = fakeQueue([row(1, JOB_A, { attempt: 1 })], {
        fault: (name) => (name === 'job_complete_step' ? { code } : undefined),
      })
      const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log: vi.fn() })

      expect(second).not.toHaveBeenCalled()
      expect(result).toEqual({ relayed: 0, succeeded: 0, retried: 0, dead: 1 })
      expect(q.named('job_fail')).toHaveLength(1)
      const args = q.named('job_fail')[0]!.args
      expect(args).toMatchObject({ p_msg_id: 1, p_give_up: true, p_reason: 'invalid' })
      expect(String(args.p_error)).toContain(code)
      expect(String(args.p_error)).not.toContain('secret-looking detail')
    },
  )

  it('does not dead-letter on other checkpoint errors (a connection or server fault)', async () => {
    const h = handler([['one', () => ({})]])
    const q = fakeQueue([row(1, JOB_A)], { fault: (name) => (name === 'job_complete_step' ? { code: '08006' } : undefined) })
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log: vi.fn() })
    expect(result).toEqual({ relayed: 0, succeeded: 0, retried: 0, dead: 0 })
    expect(q.named('job_fail')).toHaveLength(0)
  })

  it.each(['Bad', '1step', '', 'has-dash', 'a'.repeat(64), 'caf\u00e9'])(
    'dead-letters a job whose handler has the invalid step name %j as invalid, before running any step',
    async (name) => {
      const first = vi.fn(async () => ({}))
      const h = handler([['fine', first], [name, async () => ({})]])
      const q = fakeQueue([row(1, JOB_A)])
      const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log: vi.fn() })

      expect(first).not.toHaveBeenCalled()
      expect(result).toEqual({ relayed: 0, succeeded: 0, retried: 0, dead: 1 })
      expect(q.named('job_complete_step')).toHaveLength(0)
      const args = q.named('job_fail')[0]!.args
      expect(args).toMatchObject({ p_give_up: true, p_reason: 'invalid' })
      expect(String(args.p_error)).not.toContain(name || '\u0000')
    },
  )

  it('accepts step names at the limits of the pattern', async () => {
    const h = handler([['a', () => ({})], ['z9_' + 'x'.repeat(60), () => ({})]])
    const q = fakeQueue([row(1, JOB_A)])
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log: vi.fn() })
    expect(result.succeeded).toBe(1)
  })

  it('cannot acknowledge a message with no usable id, and moves on', async () => {
    const q = fakeQueue([{ msg_id: 'x', job_id: JOB_A }, row(2, JOB_B)])
    const result = await runWorker({
      dbFor: q.dbFor,
      registry: registryOf(handler([['x', async () => ({})]])),
      policy: fast,
      log: vi.fn(),
    })
    expect(result).toEqual({ relayed: 0, succeeded: 1, retried: 0, dead: 0 })
    expect(q.named('job_fail')).toHaveLength(0)
  })

  it('cuts a long error to 500 characters and never sends a stack', async () => {
    const h = handler([['boom', async () => { throw new Error('e'.repeat(2000)) }]])
    const q = fakeQueue([row(1, JOB_A)])
    await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log: vi.fn() })
    const sent = q.named('job_fail')[0]!.args.p_error as string
    expect(sent).toHaveLength(500)
    expect(sent.startsWith('Error: eee')).toBe(true)
    expect(sent).not.toContain('    at ')
  })

  it('strips NUL characters, which Postgres text refuses, before cutting the error', async () => {
    const h = handler([['boom', async () => { throw new Error('a\u0000b\u0000' + 'e'.repeat(600)) }]])
    const q = fakeQueue([row(1, JOB_A)])
    await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log: vi.fn() })
    const sent = q.named('job_fail')[0]!.args.p_error as string
    expect(sent).not.toContain('\u0000')
    expect(sent.startsWith('Error: abeee')).toBe(true)
    expect(sent).toHaveLength(500)
  })

  it('leaves no half of a surrogate pair when the cut falls inside an emoji', async () => {
    // 'Error: ' is 7 characters, so the emoji takes positions 499 and 500.
    const h = handler([['boom', async () => { throw new Error('e'.repeat(492) + '\u{1F600}tail') }]])
    const q = fakeQueue([row(1, JOB_A)])
    await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log: vi.fn() })
    const sent = q.named('job_fail')[0]!.args.p_error as string
    expect(sent).toBe('Error: ' + 'e'.repeat(492) + '\uFFFD')
    expect(sent).toHaveLength(500)
  })

  it('describes a thrown non-error without echoing it', async () => {
    const h = handler([['boom', async () => { throw 'a secret string' }]])
    const q = fakeQueue([row(1, JOB_A)])
    await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log: vi.fn() })
    expect(q.named('job_fail')[0]!.args.p_error).toBe('Error: a non-error value was thrown')
  })

  it.each([
    ['a string', 'text'],
    ['null', null],
    ['undefined', undefined],
    ['an array', [1]],
    ['a number', 7],
  ])('dead-letters a step that returns %s as invalid on the first attempt, with no checkpoint', async (_label, output) => {
    const later = vi.fn(async () => ({}))
    const h = handler([['bad', (async () => output) as unknown as () => Record<string, unknown>], ['later', later]])
    const q = fakeQueue([row(1, JOB_A, { attempt: 1 })])
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log: vi.fn() })

    expect(result).toEqual({ relayed: 0, succeeded: 0, retried: 0, dead: 1 })
    expect(q.named('job_fail')).toHaveLength(1)
    expect(q.named('job_fail')[0]!.args).toMatchObject({ p_msg_id: 1, p_give_up: true, p_reason: 'invalid' })
    expect(q.named('job_complete_step')).toHaveLength(0)
    expect(q.named('job_succeed')).toHaveLength(0)
    expect(later).not.toHaveBeenCalled()
  })

  it('dead-letters a job whose handler has two steps of one name as invalid, before running any step', async () => {
    const step = vi.fn(async () => ({}))
    const h = handler([['twice_named', step], ['other', step], ['twice_named', step]])
    const q = fakeQueue([row(1, JOB_A, { attempt: 1 })])
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log: vi.fn() })

    expect(step).not.toHaveBeenCalled()
    expect(result).toEqual({ relayed: 0, succeeded: 0, retried: 0, dead: 1 })
    expect(q.dbNames).toEqual(['jobs.worker']) // no job client was made
    expect(q.named('job_complete_step')).toHaveLength(0)
    const args = q.named('job_fail')[0]!.args
    expect(args).toMatchObject({ p_give_up: true, p_reason: 'invalid' })
    expect(String(args.p_error)).not.toContain('twice_named')
  })

  it('does not run later steps after a failure, and keeps the earlier checkpoints', async () => {
    const third = vi.fn(async () => ({}))
    const h = handler([['one', () => ({ ok: true })], ['two', () => { throw new Error('no') }], ['three', third]])
    const q = fakeQueue([row(1, JOB_A)])
    await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log: vi.fn() })
    expect(third).not.toHaveBeenCalled()
    expect(q.named('job_complete_step').map((c) => c.args.p_step)).toEqual(['one'])
  })
})

describe('runWorker: crashed jobs returned by a claim', () => {
  it('logs and counts each as dead, runs and acknowledges none, and runs the healthy job returned with them', async () => {
    const ran: string[] = []
    const h = handler([['only', async (ctx) => { ran.push(ctx.jobId); return {} }]])
    const q = fakeQueue([[crashedRow(1, JOB_A), crashedRow(2, JOB_B, { attempt: 3 }), row(3, JOB_C)]])
    const log = vi.fn()
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log })

    expect(result).toEqual({ relayed: 0, succeeded: 1, retried: 0, dead: 2 })
    expect(log.mock.calls.slice(0, 2).map((c) => c[0])).toEqual([
      JSON.stringify({ type: 'test.job', job_id: JOB_A, attempt: 5, outcome: 'crashed' }),
      JSON.stringify({ type: 'test.job', job_id: JOB_B, attempt: 3, outcome: 'crashed' }),
    ])
    expect(log).toHaveBeenCalledTimes(3)
    expect(ran).toEqual([JOB_C])
    expect(q.named('job_fail')).toHaveLength(0)
    expect(q.named('job_succeed').map((c) => c.args.p_msg_id)).toEqual([3])
    expect(q.named('job_complete_step').map((c) => c.args.p_job_id)).toEqual([JOB_C])
    expect(q.dbNames).toEqual(['jobs.worker', 'test.job'])
  })

  it('carries on after a claim that returned only crashed jobs', async () => {
    const q = fakeQueue([[crashedRow(1, JOB_A)], [crashedRow(2, JOB_B)], row(3, JOB_C)])
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(handler([['x', () => ({})]])), policy: fast, log: vi.fn() })
    expect(result).toEqual({ relayed: 0, succeeded: 1, retried: 0, dead: 2 })
    expect(q.named('job_claim')).toHaveLength(4) // the last one is empty
    expect(q.named('job_fail')).toHaveLength(0)
  })

  it('does not count crashed jobs towards maxJobs', async () => {
    const q = fakeQueue([
      [crashedRow(1, JOB_A), crashedRow(2, JOB_A), row(3, JOB_A)],
      [crashedRow(4, JOB_A)],
      row(5, JOB_B),
      row(6, JOB_C),
    ])
    const result = await runWorker({
      dbFor: q.dbFor,
      registry: registryOf(handler([['x', () => ({})]])),
      policy: fast,
      maxJobs: 2,
      log: vi.fn(),
    })
    expect(result).toEqual({ relayed: 0, succeeded: 2, retried: 0, dead: 3 })
    expect(q.remaining()).toBe(1)
  })

  it.each<[string, Row]>([
    ['nulls', { type: null, job_id: null, attempt: null }],
    ['text of the wrong shape', { type: 'Private Text', job_id: 'private-text', attempt: 'private' }],
    ['other JSON', { type: { private: 1 }, job_id: ['private'], attempt: 1.5 }],
    ['a type that is too long', { type: 'a'.repeat(65), job_id: undefined, attempt: undefined }],
  ])('logs a crashed job holding %s as nulls, and carries on', async (_label, overrides) => {
    const q = fakeQueue([crashedRow(1, JOB_A, overrides), row(2, JOB_B)])
    const log = vi.fn()
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(handler([['x', () => ({})]])), policy: fast, log })

    expect(result).toEqual({ relayed: 0, succeeded: 1, retried: 0, dead: 1 })
    expect(log.mock.calls[0]![0]).toBe(JSON.stringify({ type: null, job_id: null, attempt: null, outcome: 'crashed' }))
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/private|aaaa/i)
    expect(q.named('job_fail')).toHaveLength(0)
  })

  it('stops claiming when the time budget is spent, even if every claim returns only crashed jobs', async () => {
    let t = 1_000
    const q = fakeQueue(Array.from({ length: 10 }, (_, i) => crashedRow(i + 1, JOB_A)))
    const result = await runWorker({
      dbFor: q.dbFor,
      registry: new Map(),
      policy: fast,
      budgetMs: 45_000,
      now: () => t,
      log: () => { t += 20_000 },
    })
    expect(result).toEqual({ relayed: 0, succeeded: 0, retried: 0, dead: 3 })
    expect(q.remaining()).toBe(7)
  })
})

describe('runWorker: acknowledgements that fail', () => {
  it('logs a failed checkpoint, leaves the message for its visibility timeout and carries on with the next job', async () => {
    const ran: string[] = []
    const h = handler([['only', async (ctx) => { ran.push(ctx.jobId); return {} }]])
    const q = fakeQueue([row(1, JOB_A), row(2, JOB_B)], {
      fault: (name, args) => (name === 'job_complete_step' && args.p_job_id === JOB_A ? 'error' : undefined),
    })
    const log = vi.fn()
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log })

    expect(ran).toEqual([JOB_A, JOB_B])
    expect(result).toEqual({ relayed: 0, succeeded: 1, retried: 0, dead: 0 })
    expect(q.named('job_succeed').map((c) => c.args.p_msg_id)).toEqual([2]) // job A was not acknowledged
    expect(q.named('job_fail')).toHaveLength(0)
    const lines = log.mock.calls.map((c) => JSON.parse(c[0] as string))
    expect(lines).toContainEqual({ warn: 'job_complete_step failed', job_id: JOB_A, code: 'XX000' })
    expect(lines).toContainEqual(expect.objectContaining({ job_id: JOB_A, outcome: 'ack_failed' }))
  })

  it('stops a job at a failed checkpoint: later steps do not run', async () => {
    const second = vi.fn(async () => ({}))
    const h = handler([['one', () => ({})], ['two', second]])
    const q = fakeQueue([row(1, JOB_A)], { fault: (name) => (name === 'job_complete_step' ? 'throw' : undefined) })
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log: vi.fn() })
    expect(second).not.toHaveBeenCalled()
    expect(result).toEqual({ relayed: 0, succeeded: 0, retried: 0, dead: 0 })
  })

  it('logs a job_succeed that throws and does not count the job as succeeded', async () => {
    const q = fakeQueue([row(1, JOB_A), row(2, JOB_B)], {
      fault: (name, args) => (name === 'job_succeed' && args.p_msg_id === 1 ? 'throw' : undefined),
    })
    const log = vi.fn()
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(handler([['x', () => ({})]])), policy: fast, log })
    expect(result.succeeded).toBe(1)
    const lines = log.mock.calls.map((c) => JSON.parse(c[0] as string))
    expect(lines).toContainEqual({ warn: 'job_succeed threw', job_id: JOB_A, error: 'Error' })
  })

  it('logs a job_fail that errors and does not count the job as retried or dead', async () => {
    const h = handler([['boom', async () => { throw new Error('x') }]])
    const q = fakeQueue([row(1, JOB_A)], { fault: (name) => (name === 'job_fail' ? 'error' : undefined) })
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log: vi.fn() })
    expect(result).toEqual({ relayed: 0, succeeded: 0, retried: 0, dead: 0 })
  })

  it('does not count a job_fail that finds no message', async () => {
    const h = handler([['boom', async () => { throw new Error('x') }]])
    const q = fakeQueue([])
    q.rpc.mockImplementationOnce(async () => ({ data: 0, error: null })) // relay
    q.rpc.mockImplementationOnce(async (_n: string, _a?: Record<string, unknown>) => ({ data: [row(1, JOB_A)], error: null })) // claim
    q.rpc.mockImplementationOnce(async () => ({ data: 'missing', error: null })) // job_fail
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log: vi.fn() })
    expect(result).toEqual({ relayed: 0, succeeded: 0, retried: 0, dead: 0 })
  })

  it('keeps going when the relay fails, and reports 0 relayed', async () => {
    const q = fakeQueue([row(1, JOB_A)], { relayError: true })
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(handler([['x', () => ({})]])), policy: fast, log: vi.fn() })
    expect(result).toEqual({ relayed: 0, succeeded: 1, retried: 0, dead: 0 })
  })

  it('notes the error code and raises when the queue itself cannot be claimed from', async () => {
    const q = fakeQueue([], { claimError: true })
    const log = vi.fn()
    await expect(runWorker({ dbFor: q.dbFor, registry: new Map(), policy: fast, log })).rejects.toThrow(/job_claim failed/)
    expect(log.mock.calls.map((c) => JSON.parse(c[0] as string))).toEqual([{ warn: 'job_claim failed', code: '08006' }])
  })
})

describe('runWorker: limits', () => {
  it('stops claiming when the time budget is spent', async () => {
    let t = 1_000
    const q = fakeQueue([row(1, JOB_A), row(2, JOB_B), row(3, JOB_C)])
    const h = handler([['slow', async () => { t += 20_000; return {} }]])
    const result = await runWorker({
      dbFor: q.dbFor,
      registry: registryOf(h),
      policy: fast,
      budgetMs: 45_000,
      now: () => t,
      log: vi.fn(),
    })
    // 20 s per job against a 45 s budget: three jobs start (0, 20, 40 s), the fourth would be at 60 s.
    expect(result.succeeded).toBe(3)
    expect(q.remaining()).toBe(0)

    const q2 = fakeQueue([row(1, JOB_A), row(2, JOB_B), row(3, JOB_C)])
    t = 1_000
    const result2 = await runWorker({
      dbFor: q2.dbFor,
      registry: registryOf(h),
      policy: fast,
      budgetMs: 30_000,
      now: () => t,
      log: vi.fn(),
    })
    expect(result2.succeeded).toBe(2) // starts at 0 and 20 s; at 40 s the budget is gone
    expect(q2.remaining()).toBe(1) // the third job was never claimed
  })

  it('stops after maxJobs and leaves the rest unclaimed', async () => {
    const q = fakeQueue([row(1, JOB_A), row(2, JOB_B), row(3, JOB_C)])
    const result = await runWorker({
      dbFor: q.dbFor,
      registry: registryOf(handler([['x', () => ({})]])),
      policy: fast,
      maxJobs: 2,
      log: vi.fn(),
    })
    expect(result.succeeded).toBe(2)
    expect(q.named('job_claim')).toHaveLength(2)
    expect(q.remaining()).toBe(1)
  })

  it('claims nothing once the budget is already spent, but still relays', async () => {
    const q = fakeQueue([row(1, JOB_A)], { relayed: 2 })
    const result = await runWorker({ dbFor: q.dbFor, registry: new Map(), policy: fast, budgetMs: 0, log: vi.fn() })
    expect(result).toEqual({ relayed: 2, succeeded: 0, retried: 0, dead: 0 })
    expect(q.named('job_claim')).toHaveLength(0)
  })

  it('aborts the signal the steps see when the budget runs out, and fails a job that goes on past it', async () => {
    let aborted = false
    const after = vi.fn(async () => ({}))
    const h = handler([
      ['wait', async (ctx) => {
        await new Promise<void>((resolve) => ctx.signal.addEventListener('abort', () => resolve(), { once: true }))
        aborted = ctx.signal.aborted
        return {}
      }],
      ['after', after],
    ])
    const q = fakeQueue([row(1, JOB_A)])
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, budgetMs: 40, claimReserveMs: 0, log: vi.fn(), random: noRandom })
    expect(aborted).toBe(true)
    expect(after).not.toHaveBeenCalled()
    expect(result.retried).toBe(1)
    expect(q.named('job_fail')[0]!.args).toMatchObject({ p_error: 'BudgetSpentError: worker time budget spent', p_give_up: false })
  })

  it('retries a job cut off by the budget in 5 s, not the backoff, and still counts the attempt', async () => {
    const h = handler([
      ['wait', async (ctx) => {
        await new Promise<void>((resolve) => ctx.signal.addEventListener('abort', () => resolve(), { once: true }))
        return {}
      }],
      ['after', async () => ({})],
    ])
    // fast's backoff for attempt 2 is 20 s; the budget abort must ask for 5.
    const q = fakeQueue([row(1, JOB_A, { attempt: 2 })])
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, budgetMs: 40, claimReserveMs: 0, log: vi.fn(), random: noRandom })
    expect(result.retried).toBe(1)
    expect(q.named('job_fail')[0]!.args).toMatchObject({ p_retry_in_seconds: 5, p_give_up: false, p_reason: 'failed' })
  })

  it('still dead-letters a job cut off by the budget on its last attempt', async () => {
    const h = handler([
      ['wait', async (ctx) => {
        await new Promise<void>((resolve) => ctx.signal.addEventListener('abort', () => resolve(), { once: true }))
        return {}
      }],
      ['after', async () => ({})],
    ])
    const q = fakeQueue([row(1, JOB_A, { attempt: fast.maxAttempts })])
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, budgetMs: 40, claimReserveMs: 0, log: vi.fn(), random: noRandom })
    expect(result.dead).toBe(1)
    expect(q.named('job_fail')[0]!.args).toMatchObject({ p_give_up: true, p_reason: 'failed' })
  })

  /** A step that waits for the budget to abort, then throws what `thrown` makes of the signal. */
  const throwsAfterAbort = (thrown: (signal: AbortSignal) => unknown) =>
    handler([
      ['wait', async (ctx) => {
        await new Promise<void>((resolve) => ctx.signal.addEventListener('abort', () => resolve(), { once: true }))
        throw thrown(ctx.signal)
      }],
    ])
  const failArgsAfterAbort = async (thrown: (signal: AbortSignal) => unknown) => {
    const q = fakeQueue([row(1, JOB_A)])
    await runWorker({ dbFor: q.dbFor, registry: registryOf(throwsAfterAbort(thrown)), policy: fast, budgetMs: 40, claimReserveMs: 0, log: vi.fn(), random: noRandom })
    return q.named('job_fail')[0]!.args
  }

  it('dead-letters a PermanentJobError thrown after the budget aborted', async () => {
    const args = await failArgsAfterAbort(() => new PermanentJobError('gone'))
    expect(args).toMatchObject({ p_give_up: true, p_reason: 'permanent' })
  })

  it.each([
    ['an ordinary Error', () => new Error('unrelated')],
    ['a TimeoutError', () => new DOMException('its own timeout', 'TimeoutError')],
  ])('gives %s thrown after the abort the normal backoff', async (_label, thrown) => {
    expect(await failArgsAfterAbort(thrown)).toMatchObject({ p_retry_in_seconds: 10, p_give_up: false })
  })

  it.each([
    ['the signal\'s reason', (signal: AbortSignal) => signal.reason],
    ['an AbortError', () => new DOMException('aborted', 'AbortError')],
    ['an AbortError that is not an Error instance', () => ({ name: 'AbortError' })],
  ])('retries in 5 s when %s is thrown after the abort', async (_label, thrown) => {
    expect(await failArgsAfterAbort(thrown)).toMatchObject({ p_retry_in_seconds: 5, p_give_up: false, p_reason: 'failed' })
  })

  it('gives an AbortError the normal backoff when the budget has not aborted', async () => {
    const q = fakeQueue([row(1, JOB_A)])
    const h = handler([['own', () => { throw new DOMException('its own abort', 'AbortError') }]])
    await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log: vi.fn(), random: noRandom })
    expect(q.named('job_fail')[0]!.args).toMatchObject({ p_retry_in_seconds: 10, p_give_up: false })
  })

  it('does not use the 5 s retry for an ordinary failure', async () => {
    const q = fakeQueue([row(1, JOB_A)])
    const h = handler([['boom', () => { throw new Error('nope') }]])
    await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log: vi.fn(), random: noRandom })
    expect(q.named('job_fail')[0]!.args).toMatchObject({ p_retry_in_seconds: 10 })
  })

  it('does not claim with less than the reserve of the budget left (default 3 s)', async () => {
    const q = fakeQueue([row(1, JOB_A)], { relayed: 1 })
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(handler([['x', () => ({})]])), policy: fast, budgetMs: 2_999, now: () => 0, log: vi.fn() })
    expect(result).toEqual({ relayed: 1, succeeded: 0, retried: 0, dead: 0 })
    expect(q.named('job_claim')).toHaveLength(0)
  })

  it('claims when exactly the default reserve of 3 s is left', async () => {
    const q = fakeQueue([row(1, JOB_A)])
    const result = await runWorker({ dbFor: q.dbFor, registry: registryOf(handler([['x', () => ({})]])), policy: fast, budgetMs: 3_000, now: () => 0, log: vi.fn() })
    expect(result.succeeded).toBe(1)
  })

  it('stops claiming mid-run when a job leaves less than the reserve, and honours claimReserveMs', async () => {
    let t = 0
    const h = handler([['slow', async () => { t += 7_500; return {} }]])
    // 10 s budget, 7.5 s per job: 2.5 s are left after the first, under the default 3 s.
    const q = fakeQueue([row(1, JOB_A), row(2, JOB_B)])
    const r1 = await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, budgetMs: 10_000, now: () => t, log: vi.fn() })
    expect(r1.succeeded).toBe(1)
    expect(q.remaining()).toBe(1)

    t = 0
    const q2 = fakeQueue([row(1, JOB_A), row(2, JOB_B)])
    const r2 = await runWorker({ dbFor: q2.dbFor, registry: registryOf(h), policy: fast, budgetMs: 10_000, claimReserveMs: 2_000, now: () => t, log: vi.fn() })
    expect(r2.succeeded).toBe(2)
  })
})

describe('runWorker: logging', () => {
  it('writes one JSON line per job with type, job_id, attempt, outcome and ms, and nothing else', async () => {
    let t = 0
    const q = fakeQueue([
      row(1, JOB_A, { payload: { email: 'private@example.test' } }),
      row(2, JOB_B, { attempt: 2 }),
    ])
    const h = handler([['x', async (ctx) => { if (ctx.jobId === JOB_B) throw new Error('nope'); t += 5; return {} }]])
    const log = vi.fn()
    await runWorker({ dbFor: q.dbFor, registry: registryOf(h), policy: fast, log, now: () => t, random: noRandom })

    const lines = log.mock.calls.map((c) => c[0] as string)
    expect(lines).toHaveLength(2)
    expect(JSON.parse(lines[0]!)).toEqual({ type: 'test.job', job_id: JOB_A, attempt: 1, outcome: 'succeeded', ms: 5 })
    expect(JSON.parse(lines[1]!)).toEqual({ type: 'test.job', job_id: JOB_B, attempt: 2, outcome: 'retrying', ms: 0 })
    expect(lines.join('\n')).not.toContain('private@example.test')
  })

  it('logs a dead-lettered unknown type by name', async () => {
    const q = fakeQueue([row(1, JOB_A, { type: 'mystery.job' })])
    const log = vi.fn()
    await runWorker({ dbFor: q.dbFor, registry: new Map(), policy: fast, log })
    expect(JSON.parse(log.mock.calls[0]![0] as string)).toMatchObject({ type: 'mystery.job', outcome: 'dead' })
  })

  it('uses console.log when no logger is given', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const q = fakeQueue([row(1, JOB_A)])
      await runWorker({ dbFor: q.dbFor, registry: registryOf(handler([['x', () => ({})]])), policy: fast })
      expect(spy).toHaveBeenCalledTimes(1)
    } finally {
      spy.mockRestore()
    }
  })
})

describe('runWorker defaults', () => {
  it('uses the default policy for claim limits', async () => {
    const q = fakeQueue([])
    await runWorker({ dbFor: q.dbFor, log: vi.fn() })
    expect(q.named('job_claim')[0]!.args).toEqual({
      p_limit: 1,
      p_visibility_seconds: 120,
      p_max_attempts: DEFAULT_RETRY_POLICY.maxAttempts,
    })
  })
})
