import { describe, expect, it, vi } from 'vitest'
import type { Db } from '../db/types'
import { getHandler, JOB_HANDLERS } from './registry'
import { sampleOrganizationDigest } from './sample-organization-digest'
import { PermanentJobError, type JobContext, type JobEvent } from './types'

const ORG = 'org_01JF6Y8X2K9Q4M7V3T5R1N0P8W'

type Result = { data?: unknown; count?: number | null; error?: { code?: string } | null }

/** A fake for the two queries the sample makes. Records the table, the filter and the abort signal. */
function fakeDb(results: { organizations?: Result; memberships?: Result }) {
  const calls: Array<{ table: string; columns: string; options: unknown; filter: [string, unknown] | null }> = []
  const signals: AbortSignal[] = []
  const from = vi.fn((table: 'organizations' | 'memberships') => {
    const call = { table, columns: '', options: undefined as unknown, filter: null as [string, unknown] | null }
    calls.push(call)
    const result = results[table] ?? { data: null, count: 0, error: null }
    const chain = {
      select: (columns: string, options?: unknown) => {
        call.columns = columns
        call.options = options
        return chain
      },
      eq: (column: string, value: unknown) => {
        call.filter = [column, value]
        return chain
      },
      abortSignal: (signal: AbortSignal) => {
        signals.push(signal)
        return chain
      },
      maybeSingle: async () => ({ data: result.data ?? null, error: result.error ?? null }),
      then: (resolve: (v: unknown) => unknown) => resolve({ count: result.count ?? null, error: result.error ?? null }),
    }
    return chain
  })
  return { db: { from } as unknown as Db, calls, signals }
}

const event = (subject_id: string): JobEvent => ({
  id: 'evt_1',
  type: 'organization.created',
  org_id: subject_id,
  subject_type: 'organization',
  subject_id,
  occurred_at: '2026-12-18T00:00:00Z',
})

function ctxFor(db: Db, overrides: Partial<JobContext> = {}): JobContext {
  return {
    db,
    jobId: 'job_0000000000000000000000000A',
    attempt: 1,
    payload: {},
    event: event(ORG),
    outputs: {},
    signal: new AbortController().signal,
    log: vi.fn(),
    ...overrides,
  }
}

const step = (name: string) => sampleOrganizationDigest.steps.find((s) => s.name === name)!

describe('sample.organization_digest', () => {
  it('has the type, three steps in order, and is registered', () => {
    expect(sampleOrganizationDigest.type).toBe('sample.organization_digest')
    expect(sampleOrganizationDigest.steps.map((s) => s.name)).toEqual(['load_organization', 'count_members', 'record_digest'])
    expect(getHandler('sample.organization_digest')).toBe(sampleOrganizationDigest)
    expect(getHandler('nope')).toBeUndefined()
    expect([...JOB_HANDLERS.keys()]).toEqual(['sample.organization_digest'])
  })

  it('load_organization reads name and kind of the event\'s organization', async () => {
    const { db, calls } = fakeDb({ organizations: { data: { id: ORG, name: 'Acme', kind: 'buyer' } } })
    await expect(step('load_organization').run(ctxFor(db))).resolves.toEqual({ name: 'Acme', kind: 'buyer' })
    expect(calls).toEqual([{ table: 'organizations', columns: 'id, name, kind', options: undefined, filter: ['id', ORG] }])
  })

  it('takes the organization from payload.organization_id when there is no event', async () => {
    const { db, calls } = fakeDb({ organizations: { data: { id: ORG, name: 'Acme', kind: 'buyer' } } })
    await step('load_organization').run(ctxFor(db, { event: null, payload: { organization_id: ORG } }))
    expect(calls[0]!.filter).toEqual(['id', ORG])
  })

  it('prefers the event\'s subject over the payload', async () => {
    const other = 'org_0000000000000000000000000B'
    const { db, calls } = fakeDb({ organizations: { data: { id: ORG, name: 'Acme', kind: 'buyer' } } })
    await step('load_organization').run(ctxFor(db, { payload: { organization_id: other } }))
    expect(calls[0]!.filter).toEqual(['id', ORG])
  })

  it.each([
    ['no event and no payload id', { event: null, payload: {} }],
    ['a payload id that is not a string', { event: null, payload: { organization_id: 42 } }],
    ['a malformed payload id', { event: null, payload: { organization_id: 'org_nope' } }],
    ['another prefix', { event: null, payload: { organization_id: 'usr_01JF6Y8X2K9Q4M7V3T5R1N0P8W' } }],
    ['an event about something else', { event: event('usr_01JF6Y8X2K9Q4M7V3T5R1N0P8W') }],
  ])('fails permanently without querying for %s', async (_label, overrides) => {
    for (const name of ['load_organization', 'count_members']) {
      const { db, calls } = fakeDb({})
      const err = await step(name).run(ctxFor(db, overrides)).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(PermanentJobError)
      expect(calls).toHaveLength(0)
    }
  })

  it('load_organization fails permanently when the organization does not exist', async () => {
    const { db } = fakeDb({ organizations: { data: null } })
    const err = await step('load_organization').run(ctxFor(db)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(PermanentJobError)
    expect((err as Error).message).toBe('organization not found')
  })

  it('load_organization fails with an ordinary error (so it is retried) when the query errors, naming the code only', async () => {
    const { db } = fakeDb({ organizations: { error: { code: '08006' } } })
    const err = await step('load_organization').run(ctxFor(db)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(PermanentJobError)
    expect((err as Error).message).toBe('could not read the organization (08006)')
  })

  it('count_members counts the organization\'s memberships with an exact head count', async () => {
    const { db, calls } = fakeDb({ memberships: { count: 3 } })
    await expect(step('count_members').run(ctxFor(db))).resolves.toEqual({ members: 3 })
    expect(calls).toEqual([
      { table: 'memberships', columns: 'id', options: { count: 'exact', head: true }, filter: ['org_id', ORG] },
    ])
  })

  it('count_members treats a null count as 0 and retries on a query error', async () => {
    await expect(step('count_members').run(ctxFor(fakeDb({ memberships: { count: null } }).db))).resolves.toEqual({ members: 0 })
    const err = await step('count_members').run(ctxFor(fakeDb({ memberships: { error: { code: 'XX000' } } }).db)).catch((e: unknown) => e)
    expect(err).not.toBeInstanceOf(PermanentJobError)
    expect((err as Error).message).toBe('could not count memberships (XX000)')
  })

  it.each([
    ['load_organization', 'organizations'],
    ['count_members', 'memberships'],
  ])('%s gives its query the signal, and a query cut off by it rejects with the AbortError', async (name, table) => {
    const controller = new AbortController()
    controller.abort()
    // supabase-js answers an aborted query with an ordinary error object.
    const { db, signals } = fakeDb({ [table]: { error: { code: '' } } })
    const err = await step(name).run(ctxFor(db, { signal: controller.signal })).catch((e: unknown) => e)
    expect(err).toBe(controller.signal.reason)
    expect((err as Error).name).toBe('AbortError')
    expect(signals).toHaveLength(1)
    expect(signals[0]).toBe(controller.signal)
  })

  it('record_digest returns name, kind and members from the earlier checkpoints, and touches no table', async () => {
    const { db, calls } = fakeDb({})
    const out = await step('record_digest').run(
      ctxFor(db, { outputs: { load_organization: { name: 'Acme', kind: 'buyer' }, count_members: { members: 1 } } }),
    )
    expect(out).toEqual({ name: 'Acme', kind: 'buyer', members: 1 })
    expect(calls).toHaveLength(0)
  })

  it('record_digest fails (retryably) if an earlier checkpoint is missing', async () => {
    const { db } = fakeDb({})
    const err = await step('record_digest').run(ctxFor(db, { outputs: { load_organization: { name: 'A', kind: 'buyer' } } })).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(PermanentJobError)
  })
})
