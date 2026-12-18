/**
 * The service layer against the local Supabase stack: real Auth sign-in, real
 * JWTs, PostgREST grants and RLS. Run with `pnpm check:db`, which passes the
 * local stack's URL and keys in SUPABASE_TEST_*. Refuses any non-local URL, so
 * the secret key can never be pointed at a hosted project.
 */
import { createClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Database } from '../db/database.types'
import type { Db } from '../db/types'
import { isId } from '../ids'
import { createOrganization, listMyOrganizations, renameOrganization } from './organizations'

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
// The admin client only sets up fixtures. The code under test never sees it.
const admin = createClient<Database>(url, secretKey, noSession)
const run = crypto.randomUUID().slice(0, 8)
const authIds: string[] = []
const emails: string[] = []

/** A Db client signed in as a new Auth user, optionally linked to an Exchange user. */
async function signedIn(label: string, { linked = true } = {}): Promise<Db> {
  const email = `${label}-${run}@example.test`
  const password = crypto.randomUUID()
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (created.error) throw created.error
  authIds.push(created.data.user.id)
  emails.push(email)

  if (linked) {
    // NXGP-21 will link Auth accounts to Exchange users on sign-up.
    const { error } = await admin.from('users').insert({ auth_user_id: created.data.user.id, email, name: label })
    if (error) throw error
  }

  const db = createClient<Database>(url, publishableKey, noSession)
  const { error } = await db.auth.signInWithPassword({ email, password })
  if (error) throw error
  return db
}

let ana: Db
let ben: Db

beforeAll(async () => {
  ana = await signedIn('ana')
  ben = await signedIn('ben')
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

describe('organizations service on a real database', () => {
  it('creates an org with the caller as owner, and each user sees only their own', async () => {
    const anaOrg = await createOrganization(ana, { name: `Ana Co ${run}` })
    const benOrg = await createOrganization(ben, { name: `Ben Co ${run}` })

    expect(isId('org', anaOrg.id)).toBe(true)
    expect(anaOrg.kind).toBe('buyer')

    expect((await listMyOrganizations(ana)).map((o) => o.id)).toEqual([anaOrg.id])
    expect((await listMyOrganizations(ben)).map((o) => o.id)).toEqual([benOrg.id])

    // Asking for the other org by id returns nothing.
    const { data, error } = await ana.from('organizations').select('id').eq('id', benOrg.id)
    expect(error).toBeNull()
    expect(data).toEqual([])

    const { data: roster } = await ana.from('memberships').select('org_id, role')
    expect(roster).toEqual([{ org_id: anaOrg.id, role: 'owner' }])
  })

  it('cannot rename another org, but an owner can rename their own', async () => {
    const [anaOrg] = await listMyOrganizations(ana)
    const [benOrg] = await listMyOrganizations(ben)

    // Not an owner of Ben's org, and an org that doesn't exist, are both refused.
    await expect(renameOrganization(ana, { id: benOrg!.id, name: 'Taken' })).rejects.toMatchObject({ code: 'forbidden' })
    await expect(
      renameOrganization(ana, { id: 'org_00000000000000000000000000', name: 'Nobody' }),
    ).rejects.toMatchObject({ code: 'forbidden' })

    const renamed = await renameOrganization(ana, { id: anaOrg!.id, name: `  Ana Renamed ${run} ` })
    expect(renamed).toMatchObject({ id: anaOrg!.id, name: `Ana Renamed ${run}` })
    expect((await listMyOrganizations(ana)).map((o) => o.name)).toEqual([`Ana Renamed ${run}`])

    const { data: benStill } = await admin.from('organizations').select('name').eq('id', benOrg!.id).single()
    expect(benStill?.name).toBe(`Ben Co ${run}`)
  })

  it('has no direct update on organizations: renames go through renameOrganization', async () => {
    const [anaOrg] = await listMyOrganizations(ana)
    const direct = await ana.from('organizations').update({ name: 'Direct' }).eq('id', anaOrg!.id).select('id')
    expect(direct.error?.code).toBe('42501')
    const { data: still } = await admin.from('organizations').select('name').eq('id', anaOrg!.id).single()
    expect(still?.name).toBe(`Ana Renamed ${run}`)
  })

  it('refuses kinds other than buyer', async () => {
    await expect(createOrganization(ana, { name: 'Pub', kind: 'publisher' })).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('refuses a signed-in Auth account that is not linked to an Exchange user', async () => {
    const dee = await signedIn('dee', { linked: false })
    await expect(createOrganization(dee, { name: 'Dee Co' })).rejects.toMatchObject({ code: 'unauthenticated' })
    await expect(listMyOrganizations(dee)).resolves.toEqual([])
  })

  it('gives the publishable key alone no access at all, and says to sign in', async () => {
    const anon = createClient<Database>(url, publishableKey, noSession)
    await expect(listMyOrganizations(anon)).rejects.toMatchObject({ code: 'unauthenticated' })
    await expect(createOrganization(anon, { name: 'Anon Co' })).rejects.toMatchObject({ code: 'unauthenticated' })
    const { data, error } = await anon.from('users').select('id')
    expect(data).toBeNull()
    expect(error?.code).toBe('42501')
  })
})
