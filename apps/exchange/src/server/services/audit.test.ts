import { describe, expect, it, vi } from 'vitest'
import type { Db } from '../db/types'
import { listOrgAuditEntries, writeAuditEntry } from './audit'

const AUD = 'aud_01JF6Y8X2K9Q4M7V3T5R1N0P8W'
const ORG = 'org_01JF6Y8X2K9Q4M7V3T5R1N0P8W'
const USR = 'usr_01JF6Y8X2K9Q4M7V3T5R1N0P8W'

function fakeRpcDb(result: { data: unknown; error: unknown; status?: number }) {
  const rpc = vi.fn(async () => result)
  return { db: { rpc } as unknown as Db, rpc }
}

describe('writeAuditEntry', () => {
  it('maps the input to write_audit_entry and returns the id', async () => {
    const { db, rpc } = fakeRpcDb({ data: AUD, error: null })
    await expect(
      writeAuditEntry(db, {
        action: 'ai.resume_parse.prefill_suggested',
        subject: { type: 'resume', id: 'res_1' },
        metadata: { model: 'm', fields: 3 },
        orgId: ORG,
        actor: { type: 'user', id: USR },
      }),
    ).resolves.toBe(AUD)
    expect(rpc).toHaveBeenCalledWith('write_audit_entry', {
      p_action: 'ai.resume_parse.prefill_suggested',
      p_subject_type: 'resume',
      p_subject_id: 'res_1',
      p_metadata: { model: 'm', fields: 3 },
      p_org_id: ORG,
      p_actor_type: 'user',
      p_actor_id: USR,
    })
  })

  it('leaves out what was not given, so the database uses its defaults', async () => {
    const { db, rpc } = fakeRpcDb({ data: AUD, error: null })
    await writeAuditEntry(db, { action: 'job.finished', subject: null, orgId: null })
    expect(rpc).toHaveBeenCalledWith('write_audit_entry', { p_action: 'job.finished', p_metadata: {} })
    const args = (rpc.mock.calls[0] as unknown as [string, Record<string, unknown>])[1]
    for (const key of ['p_subject_type', 'p_subject_id', 'p_org_id', 'p_actor_type', 'p_actor_id']) {
      expect(args[key]).toBeUndefined()
    }
  })

  it('passes a system actor through', async () => {
    const { db, rpc } = fakeRpcDb({ data: AUD, error: null })
    await writeAuditEntry(db, { action: 'job.finished', actor: { type: 'system', id: 'outbox-relay' } })
    expect(rpc).toHaveBeenCalledWith('write_audit_entry', {
      p_action: 'job.finished',
      p_metadata: {},
      p_actor_type: 'system',
      p_actor_id: 'outbox-relay',
    })
  })

  it.each([
    ['empty', ''],
    ['a single word', 'created'],
    ['upper case', 'Ai.Suggested'],
    ['a leading digit', '1ai.suggested'],
    ['a trailing dot', 'ai.'],
    ['a space', 'ai. suggested'],
    ['a hyphen', 'ai.re-sume'],
    ['over 100 characters', `ai.${'x'.repeat(98)}`],
  ])('refuses an action with %s without calling the database', async (_name, action) => {
    const { db, rpc } = fakeRpcDb({ data: AUD, error: null })
    await expect(writeAuditEntry(db, { action })).rejects.toMatchObject({ code: 'invalid' })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('accepts an action of exactly 100 characters', async () => {
    const { db, rpc } = fakeRpcDb({ data: AUD, error: null })
    await writeAuditEntry(db, { action: `ai.${'x'.repeat(97)}` })
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('turns a database refusal into a ServiceError', async () => {
    const { db } = fakeRpcDb({ data: null, error: { code: '42501', message: 'the actor must be the signed-in user' } })
    await expect(writeAuditEntry(db, { action: 'job.finished' })).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('maps 22023 (bad metadata or actor) to invalid and 28000 to unauthenticated', async () => {
    const bad = fakeRpcDb({ data: null, error: { code: '22023', message: 'metadata must be a JSON object' } })
    await expect(writeAuditEntry(bad.db, { action: 'job.finished' })).rejects.toMatchObject({ code: 'invalid' })
    const out = fakeRpcDb({ data: null, error: { code: '28000', message: 'not signed in' }, status: 403 })
    await expect(writeAuditEntry(out.db, { action: 'job.finished' })).rejects.toMatchObject({ code: 'unauthenticated' })
  })
})

describe('listOrgAuditEntries', () => {
  function fakeQueryDb(result: { data: unknown; error: unknown; status?: number }) {
    const limit = vi.fn(async () => result)
    const order = vi.fn(() => ({ limit }))
    const eq = vi.fn(() => ({ order }))
    const select = vi.fn(() => ({ eq }))
    const from = vi.fn(() => ({ select }))
    return { db: { from } as unknown as Db, from, select, eq, order, limit }
  }

  const ROW = {
    id: AUD,
    at: '2026-12-15T00:00:00Z',
    tx_id: 1,
    source: 'app',
    actor_type: 'user',
    actor_id: USR,
    auth_uid: null,
    db_role: 'authenticated',
    org_id: ORG,
    action: 'job.finished',
    subject_type: null,
    subject_id: null,
    before: null,
    after: null,
    metadata: {},
  }

  it('selects the org\'s entries newest first, 50 by default', async () => {
    const { db, from, select, eq, order, limit } = fakeQueryDb({ data: [ROW], error: null })
    await expect(listOrgAuditEntries(db, ORG)).resolves.toEqual([ROW])
    expect(from).toHaveBeenCalledWith('audit_log')
    expect(select).toHaveBeenCalledWith('*')
    expect(eq).toHaveBeenCalledWith('org_id', ORG)
    expect(order).toHaveBeenCalledWith('at', { ascending: false })
    expect(limit).toHaveBeenCalledWith(50)
  })

  it('takes a limit', async () => {
    const { db, limit } = fakeQueryDb({ data: [], error: null })
    await listOrgAuditEntries(db, ORG, { limit: 5 })
    expect(limit).toHaveBeenCalledWith(5)
  })

  it('accepts the limits at both ends of the range', async () => {
    const { db, limit } = fakeQueryDb({ data: [], error: null })
    await listOrgAuditEntries(db, ORG, { limit: 1 })
    await listOrgAuditEntries(db, ORG, { limit: 200 })
    expect(limit).toHaveBeenNthCalledWith(1, 1)
    expect(limit).toHaveBeenNthCalledWith(2, 200)
  })

  it.each([
    ['zero', 0],
    ['negative', -1],
    ['over 200', 201],
    ['a fraction', 1.5],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
  ])('refuses a limit that is %s without calling the database', async (_name, value) => {
    const { db, from } = fakeQueryDb({ data: [], error: null })
    await expect(listOrgAuditEntries(db, ORG, { limit: value })).rejects.toMatchObject({ code: 'invalid' })
    expect(from).not.toHaveBeenCalled()
  })

  it('turns a query error into a ServiceError', async () => {
    const { db } = fakeQueryDb({ data: null, error: { code: '42501', message: 'permission denied' } })
    await expect(listOrgAuditEntries(db, ORG)).rejects.toMatchObject({ code: 'forbidden' })
  })
})
