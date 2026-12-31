import { describe, expect, it, vi } from 'vitest'
import { handleWorkerRequest, type WorkerRequestDeps } from './http'
import { sign } from './signature'
import type { WorkerOptions } from './worker'

const SECRET = 'test-worker-secret-not-real'
const NOW_MS = 1_700_000_000_000
const NOW_S = NOW_MS / 1000
const ENV = {
  JOBS_WORKER_SECRET: SECRET,
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_SECRET_KEY: 'fake-secret-key-for-tests',
}

async function request(opts: { ts?: number | string; sig?: string; purpose?: string; secret?: string } = {}) {
  const ts = opts.ts ?? NOW_S
  const headers = new Headers()
  headers.set('x-nxgp-jobs-timestamp', String(ts))
  headers.set('x-nxgp-jobs-signature', opts.sig ?? (await sign(opts.secret ?? SECRET, opts.purpose ?? 'jobs-worker', ts)))
  return new Request('http://localhost/exchange/api/jobs/worker', { method: 'POST', headers, body: '{}' })
}

function deps(overrides: WorkerRequestDeps = {}) {
  const run = vi.fn(async (_opts: WorkerOptions) => ({ relayed: 2, succeeded: 1, retried: 1, dead: 0 }))
  const log = vi.fn()
  const all: WorkerRequestDeps = { isEnabled: () => true, env: ENV, now: () => NOW_MS, runWorker: run, log, ...overrides }
  return { all, run, log }
}

describe('handleWorkerRequest', () => {
  it('answers 404 with the proxy body and headers when the flag is off, without checking anything else', async () => {
    const { all, run } = deps({ isEnabled: () => false })
    const res = await handleWorkerRequest(await request(), all)
    expect(res.status).toBe(404)
    expect(await res.text()).toBe('Not found')
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8')
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    expect(run).not.toHaveBeenCalled()
  })

  it('answers 404 when the flag is off even for a request with no signature', async () => {
    const { all } = deps({ isEnabled: () => false })
    const res = await handleWorkerRequest(new Request('http://localhost/x', { method: 'POST' }), all)
    expect(res.status).toBe(404)
  })

  it('answers 404 when JOBS_WORKER_SECRET is unset or blank, signed or not', async () => {
    for (const value of [undefined, '', '  ']) {
      const { all, run } = deps({ env: { ...ENV, JOBS_WORKER_SECRET: value } })
      const res = await handleWorkerRequest(await request(), all)
      expect(res.status).toBe(404)
      expect(await res.text()).toBe('Not found')
      expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow')
      expect(run).not.toHaveBeenCalled()
    }
  })

  it('answers 401 with an empty body for a request with no signature headers', async () => {
    const { all, run } = deps()
    const res = await handleWorkerRequest(new Request('http://localhost/x', { method: 'POST' }), all)
    expect(res.status).toBe(401)
    expect(await res.text()).toBe('')
    expect(run).not.toHaveBeenCalled()
  })

  it('answers 401 for a bad, tampered, stale or wrong-purpose signature', async () => {
    const cases: Array<[string, Request]> = [
      ['garbage signature', await request({ sig: 'f'.repeat(64) })],
      ['not hex', await request({ sig: 'not-a-signature' })],
      ['another secret', await request({ secret: 'some-other-secret' })],
      ['the kicker\'s purpose', await request({ purpose: 'jobs-kick' })],
      ['121 s old', await request({ ts: NOW_S - 121 })],
      ['121 s ahead', await request({ ts: NOW_S + 121 })],
    ]
    const changedAfterSigning = await request({ ts: NOW_S })
    changedAfterSigning.headers.set('x-nxgp-jobs-timestamp', String(NOW_S + 1))
    cases.push(['timestamp changed after signing', changedAfterSigning])

    for (const [label, req] of cases) {
      const { all, run } = deps()
      const res = await handleWorkerRequest(req, all)
      expect(res.status, label).toBe(401)
      expect(await res.text(), label).toBe('')
      expect(run, label).not.toHaveBeenCalled()
    }
  })

  it('accepts a signature at the edge of the 120 s window', async () => {
    for (const ts of [NOW_S - 120, NOW_S + 120]) {
      const { all } = deps()
      expect((await handleWorkerRequest(await request({ ts }), all)).status).toBe(200)
    }
  })

  it('answers 503 with an empty body and logs only variable names when Supabase is not configured', async () => {
    for (const [env, names] of [
      [{ JOBS_WORKER_SECRET: SECRET }, 'SUPABASE_URL and SUPABASE_SECRET_KEY'],
      [{ JOBS_WORKER_SECRET: SECRET, SUPABASE_URL: ENV.SUPABASE_URL }, 'SUPABASE_SECRET_KEY'],
      [{ JOBS_WORKER_SECRET: SECRET, SUPABASE_SECRET_KEY: ENV.SUPABASE_SECRET_KEY }, 'SUPABASE_URL'],
    ] as const) {
      const { all, run, log } = deps({ env })
      const res = await handleWorkerRequest(await request(), all)
      expect(res.status).toBe(503)
      expect(await res.text()).toBe('')
      expect(run).not.toHaveBeenCalled()
      const logged = log.mock.calls.map((c) => c[0]).join('\n')
      expect(logged).toContain(names)
      expect(logged).not.toContain(SECRET)
      expect(logged).not.toContain(ENV.SUPABASE_SECRET_KEY)
    }
  })

  it('answers 503 for a publishable key in SUPABASE_SECRET_KEY, without echoing it', async () => {
    const { all, log } = deps({ env: { ...ENV, SUPABASE_SECRET_KEY: 'sb_publishable_fake_for_tests' } })
    const res = await handleWorkerRequest(await request(), all)
    expect(res.status).toBe(503)
    expect(log.mock.calls.join('\n')).not.toContain('sb_publishable_fake_for_tests')
  })

  it('runs the worker for a good signature and returns the counts and nothing else', async () => {
    const { all, run } = deps()
    run.mockResolvedValueOnce({ relayed: 2, succeeded: 1, retried: 1, dead: 0, secret: 'x' } as never)
    const res = await handleWorkerRequest(await request(), all)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/json')
    expect(await res.json()).toEqual({ relayed: 2, succeeded: 1, retried: 1, dead: 0 })
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('gives the worker an 8 second budget and at most 25 jobs (8 s < the kicker\'s 10 s < pg_net\'s 15 s)', async () => {
    const { all, run } = deps()
    await handleWorkerRequest(await request(), all)
    expect(run.mock.calls[0]![0]).toMatchObject({ budgetMs: 8_000, maxJobs: 25 })
  })

  it('hands the worker a dbFor that makes secret-key clients named for the job', async () => {
    const { all, run } = deps()
    await handleWorkerRequest(await request(), all)
    const { dbFor } = run.mock.calls[0]![0]
    expect(typeof dbFor('jobs.worker').rpc).toBe('function')
    expect(() => dbFor('Bad Name')).toThrow(/Job name must match/)
  })

  it('answers 500 with an empty body when the run fails, and logs only the error name', async () => {
    const { all, run, log } = deps()
    run.mockRejectedValueOnce(new TypeError('detail that must not leak'))
    const res = await handleWorkerRequest(await request(), all)
    expect(res.status).toBe(500)
    expect(await res.text()).toBe('')
    const logged = log.mock.calls.map((c) => c[0]).join('\n')
    expect(logged).toContain('TypeError')
    expect(logged).not.toContain('detail that must not leak')
  })

  it('reads the real flag when none is injected: off unless EXCHANGE_ENABLED is true', async () => {
    const before = process.env.EXCHANGE_ENABLED
    try {
      delete process.env.EXCHANGE_ENABLED
      const { all } = deps()
      delete all.isEnabled
      expect((await handleWorkerRequest(await request(), all)).status).toBe(404)
      process.env.EXCHANGE_ENABLED = 'true'
      expect((await handleWorkerRequest(await request(), all)).status).toBe(200)
    } finally {
      if (before === undefined) delete process.env.EXCHANGE_ENABLED
      else process.env.EXCHANGE_ENABLED = before
    }
  })
})
