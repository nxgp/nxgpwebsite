import { describe, expect, it, vi } from 'vitest'
import type { Db } from '../db/types'
import { completeSignUp, getCurrentUser } from './accounts'
import { ServiceError } from './errors'

const SUB = '5f0c1c0e-6a5e-4b52-9c3b-2f0f6e1d8a11'
const ROW = {
  id: 'usr_01JF6Y8X2K9Q4M7V3T5R1N0P8W',
  email: 'ana@example.test',
  name: 'Ana',
  auth_user_id: SUB,
  user_account_types: [{ account_type: 'developer' }],
}

type Result = { data: unknown; error: unknown; status?: number }

/** A Db whose claims, users query and rpc each answer what the test says. */
function fakeDb({
  claims = { data: { claims: { sub: SUB } }, error: null } as Result,
  row = { data: ROW, error: null } as Result,
  rpc: rpcResult = { data: ROW, error: null } as Result,
} = {}) {
  const getClaims = vi.fn(async () => claims)
  const maybeSingle = vi.fn(async () => row)
  const eq = vi.fn(() => ({ maybeSingle }))
  const select = vi.fn(() => ({ eq }))
  const from = vi.fn(() => ({ select }))
  const rpc = vi.fn(async () => rpcResult)
  const getSession = vi.fn()
  return { db: { auth: { getClaims, getSession }, from, rpc } as unknown as Db, getClaims, getSession, from, select, eq, rpc }
}

describe('getCurrentUser', () => {
  it('reads the verified claims, then the caller\'s own users row with its types', async () => {
    const { db, getClaims, getSession, from, select, eq } = fakeDb()
    await expect(getCurrentUser(db)).resolves.toEqual({
      id: ROW.id,
      email: 'ana@example.test',
      name: 'Ana',
      authUserId: SUB,
      accountTypes: ['developer'],
    })
    expect(getClaims).toHaveBeenCalledTimes(1)
    expect(getSession).not.toHaveBeenCalled()
    expect(from).toHaveBeenCalledWith('users')
    expect(select).toHaveBeenCalledWith('id, email, name, auth_user_id, user_account_types(account_type)')
    expect(eq).toHaveBeenCalledWith('auth_user_id', SUB)
  })

  it('returns null with no claims, without querying', async () => {
    const { db, from } = fakeDb({ claims: { data: null, error: null } })
    await expect(getCurrentUser(db)).resolves.toBeNull()
    expect(from).not.toHaveBeenCalled()
  })

  it('returns null when the token cannot be verified', async () => {
    const { db, from } = fakeDb({ claims: { data: null, error: { name: 'AuthInvalidJwtError', message: 'invalid JWT' } } })
    await expect(getCurrentUser(db)).resolves.toBeNull()
    expect(from).not.toHaveBeenCalled()
  })

  it('returns null when signed in but not linked to a users row', async () => {
    const { db } = fakeDb({ row: { data: null, error: null } })
    await expect(getCurrentUser(db)).resolves.toBeNull()
  })

  it('sorts the account types', async () => {
    const types = ['staff', 'publisher', 'developer'].map((account_type) => ({ account_type }))
    const { db } = fakeDb({ row: { data: { ...ROW, user_account_types: types }, error: null } })
    expect((await getCurrentUser(db))?.accountTypes).toEqual(['developer', 'publisher', 'staff'])
  })

  it('gives a person with no types an empty list, and a null name stays null', async () => {
    const { db } = fakeDb({ row: { data: { ...ROW, name: null, user_account_types: [] }, error: null } })
    await expect(getCurrentUser(db)).resolves.toMatchObject({ name: null, accountTypes: [] })
  })

  it('turns a query error into a ServiceError', async () => {
    const { db } = fakeDb({ row: { data: null, error: { code: '42501', message: 'permission denied' }, status: 403 } })
    await expect(getCurrentUser(db)).rejects.toMatchObject({ code: 'forbidden' })
  })
})

describe('completeSignUp', () => {
  it('calls complete_sign_up and returns the linked person', async () => {
    const { db, rpc } = fakeDb()
    await expect(completeSignUp(db, { accountType: 'developer', name: 'Ana' })).resolves.toMatchObject({
      id: ROW.id,
      accountTypes: ['developer'],
    })
    expect(rpc).toHaveBeenCalledWith('complete_sign_up', { p_account_type: 'developer', p_name: 'Ana' })
  })

  it('passes the name through unchanged: the database owns the name rules', async () => {
    const { db, rpc } = fakeDb()
    const padded = `  ${'x'.repeat(250)}\t`
    await completeSignUp(db, { accountType: 'client', name: padded })
    expect(rpc).toHaveBeenCalledWith('complete_sign_up', { p_account_type: 'client', p_name: padded })
  })

  it('sends null when there is no name', async () => {
    const { db, rpc } = fakeDb()
    await completeSignUp(db, { accountType: 'client' })
    await completeSignUp(db, { accountType: 'client', name: undefined })
    expect(rpc).toHaveBeenNthCalledWith(1, 'complete_sign_up', { p_account_type: 'client', p_name: null })
    expect(rpc).toHaveBeenNthCalledWith(2, 'complete_sign_up', { p_account_type: 'client', p_name: null })
  })

  it.each(['staff', 'publisher', 'admin', ''])('refuses %s as forbidden without calling the database', async (type) => {
    const { db, rpc, getClaims } = fakeDb()
    const err = await completeSignUp(db, { accountType: type as 'developer' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ServiceError)
    expect(err).toMatchObject({ code: 'forbidden' })
    expect(rpc).not.toHaveBeenCalled()
    expect(getClaims).not.toHaveBeenCalled()
  })

  it.each([
    ['28000', undefined, 'unauthenticated'],
    ['42501', 403, 'forbidden'], // invitation-only type, unverified email, provider not allowed, staff
    ['22023', undefined, 'invalid'],
    ['23505', 409, 'conflict'], // other self-serve type held, email belongs to another account
    ['XX000', 500, 'unexpected'],
  ])('maps SQLSTATE %s to %s', async (code, status, expected) => {
    const { db } = fakeDb({ rpc: { data: null, error: { code, message: 'database detail' }, status } })
    const err = await completeSignUp(db, { accountType: 'developer' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ServiceError)
    expect(err).toMatchObject({ code: expected })
    expect((err as ServiceError).cause).toMatchObject({ code })
    expect((err as ServiceError).message).not.toContain('database detail')
  })

  it('reports a caller with no session as unauthenticated (PostgREST 401)', async () => {
    const { db } = fakeDb({ rpc: { data: null, error: { code: '42501', message: 'permission denied' }, status: 401 } })
    await expect(completeSignUp(db, { accountType: 'developer' })).rejects.toMatchObject({ code: 'unauthenticated' })
  })

  it('does not read the person back when the call failed', async () => {
    const { db, from } = fakeDb({ rpc: { data: null, error: { code: '23505', message: 'x' }, status: 409 } })
    await expect(completeSignUp(db, { accountType: 'client' })).rejects.toMatchObject({ code: 'conflict' })
    expect(from).not.toHaveBeenCalled()
  })

  it('reports an unexpected error if the new person cannot be read back', async () => {
    const { db } = fakeDb({ row: { data: null, error: null } })
    await expect(completeSignUp(db, { accountType: 'developer' })).rejects.toMatchObject({ code: 'unexpected' })
  })
})
