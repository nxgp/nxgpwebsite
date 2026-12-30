import { describe, expect, it } from 'vitest'
import { ID_PREFIXES, isId } from './ids'

describe('prefixed ids', () => {
  it('accepts a well-formed id with the right prefix', () => {
    expect(isId('org', 'org_01JF6Y8X2K9Q4M7V3T5R1N0P8W')).toBe(true)
    expect(isId('usr', 'usr_0000000000000000000000000A')).toBe(true)
  })

  it('accepts audit entry and domain event ids', () => {
    expect(isId('aud', 'aud_01JF6Y8X2K9Q4M7V3T5R1N0P8W')).toBe(true)
    expect(isId('evt', 'evt_01JF6Y8X2K9Q4M7V3T5R1N0P8W')).toBe(true)
    expect(isId('evt', 'aud_01JF6Y8X2K9Q4M7V3T5R1N0P8W')).toBe(false)
  })

  it('accepts job ids', () => {
    expect(isId('job', 'job_01JF6Y8X2K9Q4M7V3T5R1N0P8W')).toBe(true)
    expect(isId('job', 'evt_01JF6Y8X2K9Q4M7V3T5R1N0P8W')).toBe(false)
  })

  it('accepts user account type ids', () => {
    expect(isId('uat', 'uat_01JF6Y8X2K9Q4M7V3T5R1N0P8W')).toBe(true)
    expect(isId('usr', 'uat_01JF6Y8X2K9Q4M7V3T5R1N0P8W')).toBe(false)
  })

  it('rejects another prefix', () => {
    expect(isId('usr', 'org_01JF6Y8X2K9Q4M7V3T5R1N0P8W')).toBe(false)
  })

  it('rejects letters outside Crockford base32, lower case and wrong lengths', () => {
    expect(isId('org', 'org_01JF6Y8X2K9Q4M7V3T5R1N0P8U')).toBe(false)
    expect(isId('org', 'org_01jf6y8x2k9q4m7v3t5r1n0p8w')).toBe(false)
    expect(isId('org', 'org_01JF6Y8X2K9Q4M7V3T5R1N0P8')).toBe(false)
    expect(isId('org', 'org_01JF6Y8X2K9Q4M7V3T5R1N0P8WX')).toBe(false)
  })

  it('rejects non-strings', () => {
    expect(isId('org', undefined)).toBe(false)
    expect(isId('org', 42)).toBe(false)
  })

  it('keeps the prefixes the database uses', () => {
    // Must match app.new_id('...') defaults in supabase/migrations.
    expect(ID_PREFIXES).toEqual({
      user: 'usr',
      organization: 'org',
      membership: 'mem',
      auditEntry: 'aud',
      domainEvent: 'evt',
      job: 'job',
      userAccountType: 'uat',
    })
  })
})
