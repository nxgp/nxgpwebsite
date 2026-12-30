/**
 * Sign-up linking against the local Supabase stack: real Auth sign-in, real
 * JWTs, PostgREST grants and RLS. Run with `pnpm check:db`, like
 * organizations.integration.test.ts (see there for how it runs). Refuses any
 * non-local URL, so the secret key can never be pointed at a hosted project.
 *
 * Sign-in methods other than email can't be created on the local stack, so the
 * provider matrix (GitHub, Google, Microsoft, mixed identities) is covered by
 * pgTAP only: supabase/tests/accounts.test.sql.
 */
import { createClient } from '@supabase/supabase-js'
import { afterAll, describe, expect, it } from 'vitest'
import type { Database } from '../db/database.types'
import type { Db } from '../db/types'
import { isId } from '../ids'
import { completeSignUp, getCurrentUser } from './accounts'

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
// The admin client sets up fixtures and reads the audit log and outbox. The code under test never sees it.
const admin = createClient<Database>(url, secretKey, noSession)
const run = crypto.randomUUID().slice(0, 8)
const authIds: string[] = []
const emails: string[] = []

/** A Db client signed in as a new, email-confirmed Auth user with no Exchange user yet. */
async function signedIn(label: string): Promise<Db> {
  const email = `${label}-${run}@example.test`
  const password = crypto.randomUUID()
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (created.error) throw created.error
  authIds.push(created.data.user.id)
  emails.push(email)

  const db = createClient<Database>(url, publishableKey, noSession)
  const { error } = await db.auth.signInWithPassword({ email, password })
  if (error) throw error
  return db
}

// audit_log and domain_events are not cleaned up: nothing can delete them.
// Deleting the users row removes its type rows too.
afterAll(async () => {
  await admin.from('users').delete().in('email', emails)
  for (const id of authIds) await admin.auth.admin.deleteUser(id)
})

describe('account linking on a real database', () => {
  it('links a confirmed Auth user on sign-up, and getCurrentUser returns them', async () => {
    const ana = await signedIn('ana')

    // Signed in, but not linked yet.
    await expect(getCurrentUser(ana)).resolves.toBeNull()

    const user = await completeSignUp(ana, { accountType: 'developer', name: `  Ana ${run}  ` })
    expect(isId('usr', user.id)).toBe(true)
    expect(user).toMatchObject({
      email: `ana-${run}@example.test`,
      name: `Ana ${run}`,
      accountTypes: ['developer'],
    })
    expect(await getCurrentUser(ana)).toEqual(user)

    const { data: types } = await ana.from('user_account_types').select('id, account_type, source')
    expect(types).toHaveLength(1)
    expect(types![0]).toMatchObject({ account_type: 'developer', source: 'self_serve' })
    expect(isId('uat', types![0]!.id)).toBe(true)
  })

  it('leaves audit entries and one user.signed_up event in one transaction, as the new user', async () => {
    const eve = await signedIn('eve')
    const user = await completeSignUp(eve, { accountType: 'client' })

    const events = await admin.from('domain_events').select('*').eq('subject_id', user.id)
    expect(events.error).toBeNull()
    expect(events.data).toHaveLength(1)
    const event = events.data![0]!
    expect(event).toMatchObject({
      type: 'user.signed_up',
      subject_type: 'user',
      org_id: null,
      actor_type: 'user',
      actor_id: user.id,
      payload: { account_type: 'client' },
      status: 'pending',
    })

    const audit = await admin.from('audit_log').select('action, actor_type, actor_id, org_id').eq('tx_id', event.tx_id)
    expect(audit.error).toBeNull()
    expect(audit.data!.map((e) => e.action).sort()).toEqual(['user_account_types.insert', 'users.insert'])
    for (const row of audit.data!) {
      expect(row).toMatchObject({ actor_type: 'user', actor_id: user.id, org_id: null })
    }
  })

  it('is idempotent: asking again changes nothing and writes nothing', async () => {
    const ben = await signedIn('ben')
    const first = await completeSignUp(ben, { accountType: 'developer', name: 'Ben' })

    const before = await admin.from('audit_log').select('id', { count: 'exact', head: true }).eq('actor_id', first.id)
    const second = await completeSignUp(ben, { accountType: 'developer', name: 'Another Name' })
    expect(second).toEqual(first)
    expect(second.name).toBe('Ben')

    const after = await admin.from('audit_log').select('id', { count: 'exact', head: true }).eq('actor_id', first.id)
    expect(after.count).toBe(before.count)
    const events = await admin.from('domain_events').select('id').eq('subject_id', first.id)
    expect(events.data).toHaveLength(1)
  })

  it('treats switching to the other self-serve type as a conflict', async () => {
    const cy = await signedIn('cy')
    const user = await completeSignUp(cy, { accountType: 'developer' })

    await expect(completeSignUp(cy, { accountType: 'client' })).rejects.toMatchObject({ code: 'conflict' })
    expect((await getCurrentUser(cy))?.accountTypes).toEqual(['developer'])
    const events = await admin.from('domain_events').select('id').eq('subject_id', user.id)
    expect(events.data).toHaveLength(1)
  })

  it('refuses publisher and staff before calling the database', async () => {
    const dee = await signedIn('dee')
    await expect(completeSignUp(dee, { accountType: 'staff' as 'developer' })).rejects.toMatchObject({ code: 'forbidden' })
    await expect(completeSignUp(dee, { accountType: 'publisher' as 'developer' })).rejects.toMatchObject({ code: 'forbidden' })
    await expect(getCurrentUser(dee)).resolves.toBeNull()
  })

  it('does not let the secret key (service_role) call complete_sign_up', async () => {
    const { error } = await admin.rpc('complete_sign_up', { p_account_type: 'developer' })
    expect(error?.code).toBe('42501')
  })

  it('says to sign in when there is no session at all', async () => {
    const anon = createClient<Database>(url, publishableKey, noSession)
    await expect(getCurrentUser(anon)).resolves.toBeNull()
    await expect(completeSignUp(anon, { accountType: 'developer' })).rejects.toMatchObject({ code: 'unauthenticated' })
  })

  it('never shows one user another user\'s type rows', async () => {
    const fay = await signedIn('fay')
    const gus = await signedIn('gus')
    const fayUser = await completeSignUp(fay, { accountType: 'developer' })
    const gusUser = await completeSignUp(gus, { accountType: 'client' })

    const fayRows = await fay.from('user_account_types').select('user_id, account_type')
    expect(fayRows.data).toEqual([{ user_id: fayUser.id, account_type: 'developer' }])
    const gusRows = await gus.from('user_account_types').select('user_id, account_type')
    expect(gusRows.data).toEqual([{ user_id: gusUser.id, account_type: 'client' }])

    // Asking for the other person's rows by id returns nothing, and no direct writes work.
    const other = await fay.from('user_account_types').select('id').eq('user_id', gusUser.id)
    expect(other.error).toBeNull()
    expect(other.data).toEqual([])
    const insert = await fay.from('user_account_types').insert({ user_id: fayUser.id, account_type: 'publisher', source: 'self_serve' })
    expect(insert.error?.code).toBe('42501')
    const del = await fay.from('user_account_types').delete().eq('user_id', fayUser.id)
    expect(del.error?.code).toBe('42501')
    expect((await getCurrentUser(fay))?.accountTypes).toEqual(['developer'])
  })

  it('gives a type row alone no access to organizations', async () => {
    const hal = await signedIn('hal')
    await completeSignUp(hal, { accountType: 'developer' })
    const { data, error } = await hal.from('organizations').select('id')
    expect(error).toBeNull()
    expect(data).toEqual([])
  })
})
