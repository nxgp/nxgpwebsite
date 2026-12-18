import { describe, expect, it, vi } from 'vitest'
import type { Db } from '../db/types'
import { ServiceError } from './errors'
import { createOrganization, listMyOrganizations, renameOrganization } from './organizations'

const ORG = {
  id: 'org_01JF6Y8X2K9Q4M7V3T5R1N0P8W' as const,
  kind: 'buyer' as const,
  name: 'Acme',
  created_at: '2026-12-08T00:00:00Z',
  updated_at: '2026-12-08T00:00:00Z',
}

function fakeDb(result: { data: unknown; error: unknown; status?: number }) {
  const order = vi.fn(async () => result)
  const select = vi.fn(() => ({ order }))
  const from = vi.fn(() => ({ select }))
  const rpc = vi.fn(async () => result)
  return { db: { rpc, from } as unknown as Db, rpc, from, select, order }
}

describe('createOrganization', () => {
  it('calls create_organization with a trimmed name and buyer by default', async () => {
    const { db, rpc } = fakeDb({ data: ORG, error: null })
    await expect(createOrganization(db, { name: '  Acme  ' })).resolves.toEqual(ORG)
    expect(rpc).toHaveBeenCalledWith('create_organization', { p_name: 'Acme', p_kind: 'buyer' })
  })

  it('refuses a blank or overlong name without calling the database', async () => {
    const { db, rpc } = fakeDb({ data: ORG, error: null })
    await expect(createOrganization(db, { name: '   ' })).rejects.toMatchObject({ code: 'invalid' })
    await expect(createOrganization(db, { name: 'x'.repeat(201) })).rejects.toMatchObject({ code: 'invalid' })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('turns a database refusal into a ServiceError', async () => {
    const { db } = fakeDb({ data: null, error: { code: '42501', message: 'only buyer organizations can be created' } })
    const err = await createOrganization(db, { name: 'Pub', kind: 'publisher' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ServiceError)
    expect(err).toMatchObject({ code: 'forbidden', message: "You don't have permission to do that." })
  })

  it('reports a signed-in but unlinked caller as unauthenticated (28000)', async () => {
    const { db } = fakeDb({ data: null, error: { code: '28000', message: 'not signed in' }, status: 403 })
    await expect(createOrganization(db, { name: 'Acme' })).rejects.toMatchObject({ code: 'unauthenticated' })
  })

  it('reports a caller with no session as unauthenticated (PostgREST 401)', async () => {
    const { db } = fakeDb({ data: null, error: { code: '42501', message: 'permission denied' }, status: 401 })
    await expect(createOrganization(db, { name: 'Acme' })).rejects.toMatchObject({ code: 'unauthenticated' })
  })
})

describe('renameOrganization', () => {
  it('calls rename_organization with the id and a trimmed name', async () => {
    const renamed = { ...ORG, name: 'Acme Ltd' }
    const { db, rpc } = fakeDb({ data: renamed, error: null })
    await expect(renameOrganization(db, { id: ORG.id, name: '  Acme Ltd\n' })).resolves.toEqual(renamed)
    expect(rpc).toHaveBeenCalledWith('rename_organization', { p_org: ORG.id, p_name: 'Acme Ltd' })
  })

  it('refuses a blank or overlong name without calling the database', async () => {
    const { db, rpc } = fakeDb({ data: ORG, error: null })
    await expect(renameOrganization(db, { id: ORG.id, name: ' \t ' })).rejects.toMatchObject({ code: 'invalid' })
    await expect(renameOrganization(db, { id: ORG.id, name: 'x'.repeat(201) })).rejects.toMatchObject({ code: 'invalid' })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('accepts a name of exactly 200 characters', async () => {
    const { db, rpc } = fakeDb({ data: ORG, error: null })
    await renameOrganization(db, { id: ORG.id, name: 'x'.repeat(200) })
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('turns a refusal (not an owner, or no such organization) into forbidden', async () => {
    const { db } = fakeDb({ data: null, error: { code: '42501', message: 'only an owner can rename an organization' } })
    const err = await renameOrganization(db, { id: ORG.id, name: 'Taken' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ServiceError)
    expect(err).toMatchObject({ code: 'forbidden' })
  })

  it('reports a caller who is not signed in (28000) as unauthenticated', async () => {
    const { db } = fakeDb({ data: null, error: { code: '28000', message: 'not signed in' }, status: 403 })
    await expect(renameOrganization(db, { id: ORG.id, name: 'Acme' })).rejects.toMatchObject({ code: 'unauthenticated' })
  })
})

describe('listMyOrganizations', () => {
  it('selects organizations oldest first and leaves filtering to RLS', async () => {
    const { db, from, select, order } = fakeDb({ data: [ORG], error: null })
    await expect(listMyOrganizations(db)).resolves.toEqual([ORG])
    expect(from).toHaveBeenCalledWith('organizations')
    expect(select).toHaveBeenCalledWith('id, kind, name, created_at, updated_at')
    expect(order).toHaveBeenCalledWith('created_at', { ascending: true })
  })

  it('turns a query error into a ServiceError', async () => {
    const { db } = fakeDb({ data: null, error: { code: '42501', message: 'permission denied' } })
    await expect(listMyOrganizations(db)).rejects.toMatchObject({ code: 'forbidden' })
  })
})
