import { afterEach, describe, expect, it, vi } from 'vitest'
import { isExchangeEnabled } from './flags'

afterEach(() => vi.unstubAllEnvs())

describe('isExchangeEnabled', () => {
  it('is off when unset', () => {
    vi.stubEnv('EXCHANGE_ENABLED', undefined)
    expect(isExchangeEnabled()).toBe(false)
  })

  it.each(['', 'false', '0', 'TRUE', '1', 'yes'])('is off for %j', (v) => {
    vi.stubEnv('EXCHANGE_ENABLED', v)
    expect(isExchangeEnabled()).toBe(false)
  })

  it('is on only for "true"', () => {
    vi.stubEnv('EXCHANGE_ENABLED', 'true')
    expect(isExchangeEnabled()).toBe(true)
  })
})
