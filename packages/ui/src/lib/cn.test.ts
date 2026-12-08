import { describe, expect, it } from 'vitest'
import { cn } from './cn'

describe('cn', () => {
  it('joins strings', () => {
    expect(cn('a', 'b')).toBe('a b')
  })
  it('drops false, null, undefined and empty strings', () => {
    expect(cn('a', false, null, undefined, '', 'b')).toBe('a b')
  })
  it('returns an empty string with no arguments', () => {
    expect(cn()).toBe('')
  })
})
