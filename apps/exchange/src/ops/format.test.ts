import { describe, expect, it } from 'vitest'
import { formatDate, formatDateTime } from './format'

describe('formatDate', () => {
  it('prints a short US date', () => {
    expect(formatDate('2026-12-28T14:05:00Z')).toBe('Dec 28, 2026')
  })

  it('uses the UTC day, not the one in the given zone', () => {
    expect(formatDate('2026-12-28T23:30:00-05:00')).toBe('Dec 29, 2026')
  })
})

describe('formatDateTime', () => {
  it('prints date and time in UTC with plain spaces', () => {
    expect(formatDateTime('2026-12-28T14:05:00Z')).toBe('Dec 28, 2026, 2:05 PM UTC')
  })

  it('converts from another zone', () => {
    expect(formatDateTime('2026-12-28T01:00:00+02:00')).toBe('Dec 27, 2026, 11:00 PM UTC')
  })

  it('prints midnight as 12 AM', () => {
    expect(formatDateTime('2026-12-01T00:00:00Z')).toBe('Dec 1, 2026, 12:00 AM UTC')
  })
})
