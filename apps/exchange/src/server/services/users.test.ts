import { describe, expect, it, vi } from 'vitest'
import type { Db } from '../db/types'
import { updateMyName } from './users'

const USER = {
  id: 'usr_01JF6Y8X2K9Q4M7V3T5R1N0P8W',
  auth_user_id: '5f0c1c0e-6a5e-4b52-9c3b-2f0f6e1d8a11',
  email: 'ana@example.test',
  name: 'Ana',
  created_at: '2026-12-08T00:00:00Z',
  updated_at: '2026-12-08T00:00:00Z',
}

function fakeDb(result: { data: unknown; error: unknown; status?: number }) {
  const rpc = vi.fn(async () => result)
  return { db: { rpc } as unknown as Db, rpc }
}

describe('updateMyName', () => {
  it('calls update_my_name with a trimmed name and returns the row', async () => {
    const { db, rpc } = fakeDb({ data: USER, error: null })
    await expect(updateMyName(db, { name: '  Ana\t' })).resolves.toEqual(USER)
    expect(rpc).toHaveBeenCalledWith('update_my_name', { p_name: 'Ana' })
  })

  it('sends null for a blank name or null', async () => {
    const cleared = { ...USER, name: null }
    const { db, rpc } = fakeDb({ data: cleared, error: null })
    await updateMyName(db, { name: '   ' })
    await updateMyName(db, { name: null })
    expect(rpc).toHaveBeenNthCalledWith(1, 'update_my_name', { p_name: null })
    expect(rpc).toHaveBeenNthCalledWith(2, 'update_my_name', { p_name: null })
  })

  it('refuses a name over 200 characters without calling the database', async () => {
    const { db, rpc } = fakeDb({ data: USER, error: null })
    await expect(updateMyName(db, { name: 'x'.repeat(201) })).rejects.toMatchObject({ code: 'invalid' })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('accepts a name of exactly 200 characters', async () => {
    const { db, rpc } = fakeDb({ data: USER, error: null })
    await updateMyName(db, { name: 'x'.repeat(200) })
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('reports a caller who is not signed in or not linked (28000) as unauthenticated', async () => {
    const { db } = fakeDb({ data: null, error: { code: '28000', message: 'not signed in' }, status: 403 })
    await expect(updateMyName(db, { name: 'Ana' })).rejects.toMatchObject({ code: 'unauthenticated' })
  })

  it('reports a caller with no session as unauthenticated (PostgREST 401)', async () => {
    const { db } = fakeDb({ data: null, error: { code: '42501', message: 'permission denied' }, status: 401 })
    await expect(updateMyName(db, { name: 'Ana' })).rejects.toMatchObject({ code: 'unauthenticated' })
  })
})
