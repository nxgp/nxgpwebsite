import { describe, expect, it } from 'vitest'
import { ServiceError, toServiceError } from './errors'

describe('toServiceError', () => {
  it.each([
    ['28000', 'unauthenticated'],
    ['42501', 'forbidden'],
    ['23514', 'invalid'],
    ['23502', 'invalid'],
    ['22P02', 'invalid'],
    ['23505', 'conflict'],
    ['PGRST116', 'not_found'],
    ['XX000', 'unexpected'],
    [undefined, 'unexpected'],
  ])('maps %s to %s', (code, expected) => {
    expect(toServiceError({ code }).code).toBe(expected)
  })

  it('reports a PostgREST 401 (no session) as unauthenticated, whatever the code', () => {
    expect(toServiceError({ code: '42501' }, 401).code).toBe('unauthenticated')
    expect(toServiceError({ code: '42501' }, 403).code).toBe('forbidden')
  })

  it('keeps the database error as the cause, out of the message', () => {
    const dbError = { code: '23514', message: 'new row violates check constraint "organizations_name_check"' }
    const err = toServiceError(dbError)
    expect(err).toBeInstanceOf(ServiceError)
    expect(err.cause).toBe(dbError)
    expect(err.message).not.toContain('organizations_name_check')
  })
})
