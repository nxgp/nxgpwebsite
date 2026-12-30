/**
 * Every service-layer write leaves audit rows and a domain event, in one
 * transaction, and the audit log and outbox are closed to API callers. Against
 * the local Supabase stack, like organizations.integration.test.ts (see there
 * for how it runs). audit_log is append-only and domain_events is never
 * deleted, so cleanup only removes users, organizations and Auth users.
 */
import { createClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Database } from '../db/database.types'
import type { Db } from '../db/types'
import { isId, type OrganizationId } from '../ids'
import { listOrgAuditEntries, writeAuditEntry } from './audit'
import { createOrganization, renameOrganization } from './organizations'
import { updateMyName } from './users'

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
// The admin client reads the audit log and outbox and sets up fixtures. The code under test never sees it.
const admin = createClient<Database>(url, secretKey, noSession)
const run = crypto.randomUUID().slice(0, 8)
const authIds: string[] = []
const emails: string[] = []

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
let ben: Person
let anaOrg: OrganizationId

beforeAll(async () => {
  ana = await signedIn('ana')
  ben = await signedIn('ben')
  anaOrg = (await createOrganization(ana.db, { name: `Ana Audit Co ${run}` })).id
})

// audit_log and domain_events are not cleaned up: nothing can delete them.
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

/** What one write is expected to leave behind. */
type WriteCase = {
  name: string
  /** Does the write as `who`, and says which subject and organization the event is about. */
  act: (who: Person) => Promise<{ subjectId: string; orgId: string | null }>
  event: { type: string; subjectType: string }
  /** Audit rows that must be among those written. `onSubject` rows are about the event's subject. */
  audit: { action: string; subjectType: string; onSubject: boolean }[]
}

// The single list of service-layer writes. A new service write must be added
// here: it proves the write leaves its audit rows and exactly one event, in one
// transaction, attributed to the caller. (The pgTAP guards in
// supabase/tests/rls_coverage.test.sql stop a write from skipping the event.)
const SERVICE_WRITES: WriteCase[] = [
  {
    name: 'createOrganization',
    act: async (who) => {
      const org = await createOrganization(who.db, { name: `Created ${run}` })
      return { subjectId: org.id, orgId: org.id }
    },
    event: { type: 'organization.created', subjectType: 'organization' },
    audit: [
      { action: 'organizations.insert', subjectType: 'organizations', onSubject: true },
      { action: 'memberships.insert', subjectType: 'memberships', onSubject: false },
    ],
  },
  {
    name: 'renameOrganization',
    act: async (who) => {
      const org = await createOrganization(who.db, { name: `To rename ${run}` })
      await renameOrganization(who.db, { id: org.id, name: `Renamed ${run}` })
      return { subjectId: org.id, orgId: org.id }
    },
    event: { type: 'organization.renamed', subjectType: 'organization' },
    audit: [{ action: 'organizations.update', subjectType: 'organizations', onSubject: true }],
  },
  {
    name: 'updateMyName',
    act: async (who) => {
      await updateMyName(who.db, { name: `Ana Renamed ${run}` })
      return { subjectId: who.userId, orgId: null }
    },
    event: { type: 'user.renamed', subjectType: 'user' },
    audit: [{ action: 'users.update', subjectType: 'users', onSubject: true }],
  },
]

describe('every service write leaves audit rows and one event in one transaction', () => {
  it.each(SERVICE_WRITES)('$name', async (write) => {
    const { subjectId, orgId } = await write.act(ana)

    // Exactly one event of this type about this subject, attributed to the caller.
    const events = await admin
      .from('domain_events')
      .select('*')
      .eq('type', write.event.type)
      .eq('subject_id', subjectId)
    expect(events.error).toBeNull()
    expect(events.data).toHaveLength(1)
    const event = events.data![0]!
    expect(isId('evt', event.id)).toBe(true)
    expect(event).toMatchObject({
      subject_type: write.event.subjectType,
      org_id: orgId,
      actor_type: 'user',
      actor_id: ana.userId,
    })
    // The cron relay (every 30 s) may already have published it.
    expect(['pending', 'published']).toContain(event.status)

    // Everything the transaction wrote shares its tx_id: one event, the expected audit rows, all by the caller.
    const sameTxEvents = await admin.from('domain_events').select('id').eq('tx_id', event.tx_id)
    expect(sameTxEvents.data).toHaveLength(1)

    const audit = await admin.from('audit_log').select('*').eq('tx_id', event.tx_id)
    expect(audit.error).toBeNull()
    for (const expected of write.audit) {
      const match = audit.data!.filter(
        (row) =>
          row.source === 'row' &&
          row.action === expected.action &&
          row.subject_type === expected.subjectType &&
          (!expected.onSubject || row.subject_id === subjectId),
      )
      expect(match.length, `${expected.action} audit row`).toBeGreaterThanOrEqual(1)
    }
    expect(audit.data!.length).toBeGreaterThanOrEqual(write.audit.length)
    for (const row of audit.data!) {
      expect(isId('aud', row.id)).toBe(true)
      expect(row).toMatchObject({ actor_type: 'user', actor_id: ana.userId, db_role: 'authenticated' })
    }
  })
})

describe('writeAuditEntry', () => {
  it('writes an app entry, attributed to the caller, and no event in its transaction', async () => {
    const id = await writeAuditEntry(ana.db, {
      action: 'ai.resume_parse.prefill_suggested',
      subject: { type: 'resume', id: `res-${run}` },
      metadata: { fields: 3 },
      orgId: anaOrg,
    })
    expect(isId('aud', id)).toBe(true)

    const { data: row, error } = await admin.from('audit_log').select('*').eq('id', id).single()
    expect(error).toBeNull()
    expect(row).toMatchObject({
      source: 'app',
      action: 'ai.resume_parse.prefill_suggested',
      subject_type: 'resume',
      subject_id: `res-${run}`,
      org_id: anaOrg,
      metadata: { fields: 3 },
      actor_type: 'user',
      actor_id: ana.userId,
      before: null,
      after: null,
    })

    const events = await admin.from('domain_events').select('id').eq('tx_id', row!.tx_id)
    expect(events.error).toBeNull()
    expect(events.data).toEqual([])
    const sameTx = await admin.from('audit_log').select('id').eq('tx_id', row!.tx_id)
    expect(sameTx.data).toEqual([{ id }])
  })

  it('refuses an organization the caller is not in, and another user as the actor', async () => {
    await expect(writeAuditEntry(ben.db, { action: 'job.finished', orgId: anaOrg })).rejects.toMatchObject({
      code: 'forbidden',
    })
    await expect(
      writeAuditEntry(ben.db, { action: 'job.finished', actor: { type: 'user', id: ana.userId } }),
    ).rejects.toMatchObject({ code: 'forbidden' })
    await expect(
      writeAuditEntry(ben.db, { action: 'job.finished', actor: { type: 'system', id: 'a-job' } }),
    ).rejects.toMatchObject({ code: 'forbidden' })
  })
})

describe('reading the audit log', () => {
  it("lets a member list their org's entries, newest first, and nobody else", async () => {
    const entries = await listOrgAuditEntries(ana.db, anaOrg)
    expect(entries.length).toBeGreaterThanOrEqual(2)
    expect(entries.every((e) => e.org_id === anaOrg && isId('aud', e.id))).toBe(true)
    expect(entries.map((e) => e.action)).toEqual(expect.arrayContaining(['organizations.insert', 'ai.resume_parse.prefill_suggested']))
    for (let i = 1; i < entries.length; i++) {
      expect(entries[i - 1]!.at >= entries[i]!.at).toBe(true)
    }

    expect(await listOrgAuditEntries(ana.db, anaOrg, { limit: 1 })).toHaveLength(1)
    expect(await listOrgAuditEntries(ben.db, anaOrg)).toEqual([])
  })

  it('keeps users entries (no org) out of the API', async () => {
    const { data, error } = await ana.db.from('audit_log').select('id').eq('action', 'users.insert')
    expect(error).toBeNull()
    expect(data).toEqual([])
  })
})

describe('the audit log is append-only and the outbox is closed', () => {
  let entryId: string

  beforeAll(async () => {
    entryId = await writeAuditEntry(ana.db, { action: 'test.append_only', orgId: anaOrg })
  })

  it('refuses a direct update or delete by a signed-in user (42501)', async () => {
    const updated = await ana.db.from('audit_log').update({ action: 'test.tampered' }).eq('id', entryId)
    expect(updated.error?.code).toBe('42501')
    const deleted = await ana.db.from('audit_log').delete().eq('id', entryId)
    expect(deleted.error?.code).toBe('42501')
  })

  it('refuses update and delete even with the secret key (42501)', async () => {
    const updated = await admin.from('audit_log').update({ action: 'test.tampered' }).eq('id', entryId)
    expect(updated.error?.code).toBe('42501')
    const deleted = await admin.from('audit_log').delete().eq('id', entryId)
    expect(deleted.error?.code).toBe('42501')

    const { data } = await admin.from('audit_log').select('action').eq('id', entryId).single()
    expect(data?.action).toBe('test.append_only')
  })

  it('does not let a signed-in user read domain_events (42501)', async () => {
    const { data, error } = await ana.db.from('domain_events').select('id')
    expect(data).toBeNull()
    expect(error?.code).toBe('42501')
  })
})

describe('named jobs', () => {
  it('records the x-nxgp-job header as the system actor, so the header reaches Postgres through the API gateway', async () => {
    const job = createClient<Database>(url, secretKey, {
      ...noSession,
      global: { headers: { 'x-nxgp-job': 'test-job' } },
    })
    const email = `job-${run}@example.test`
    emails.push(email)
    const inserted = await job.from('users').insert({ email, name: 'Job' }).select('id').single()
    expect(inserted.error).toBeNull()

    const { data, error } = await admin
      .from('audit_log')
      .select('actor_type, actor_id, db_role, org_id')
      .eq('subject_id', inserted.data!.id)
      .eq('action', 'users.insert')
      .single()
    expect(error).toBeNull()
    expect(data).toEqual({ actor_type: 'system', actor_id: 'test-job', db_role: 'service_role', org_id: null })
  })
})
