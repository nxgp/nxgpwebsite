import { describe, expect, it } from 'vitest'
import { PROVIDERS_BY_ACCOUNT_TYPE, SELF_SERVE_ACCOUNT_TYPES, isSelfServeAccountType } from './account-rules'

describe('isSelfServeAccountType', () => {
  it('accepts developer and client', () => {
    expect(isSelfServeAccountType('developer')).toBe(true)
    expect(isSelfServeAccountType('client')).toBe(true)
  })

  it('refuses publisher and staff: those come only by invitation', () => {
    expect(isSelfServeAccountType('publisher')).toBe(false)
    expect(isSelfServeAccountType('staff')).toBe(false)
  })

  it('refuses anything else, including other cases and non-strings', () => {
    for (const value of ['', 'Developer', ' client', 'admin', 'toString', undefined, null, 1, {}, ['client']]) {
      expect(isSelfServeAccountType(value)).toBe(false)
    }
  })

  it('lists exactly the two self-serve types', () => {
    expect([...SELF_SERVE_ACCOUNT_TYPES]).toEqual(['developer', 'client'])
  })
})

describe('PROVIDERS_BY_ACCOUNT_TYPE', () => {
  // Must match the table in public.complete_sign_up (supabase/migrations) and
  // the provider matrix in supabase/tests/accounts.test.sql.
  it('holds the sign-in methods each type allows', () => {
    expect(PROVIDERS_BY_ACCOUNT_TYPE).toEqual({
      developer: ['email', 'github'],
      client: ['email', 'google', 'azure'],
      publisher: ['email'],
      staff: ['email'],
    })
  })

  it('lets every type sign in by email link', () => {
    for (const providers of Object.values(PROVIDERS_BY_ACCOUNT_TYPE)) {
      expect(providers).toContain('email')
    }
  })
})
