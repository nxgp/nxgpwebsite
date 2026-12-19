import { describe, expect, it } from 'vitest'
import { newId, ulid } from './ids'

describe('ids', () => {
  it('makes 26 character ULIDs with a prefix', () => {
    expect(ulid()).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
    expect(newId('aic')).toMatch(/^aic_[0-9A-HJKMNP-TV-Z]{26}$/)
  })

  it('sorts by creation time', () => {
    expect(ulid(1_000) < ulid(2_000)).toBe(true)
  })

  it('does not repeat', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => newId('aud')))
    expect(ids.size).toBe(1000)
  })
})
