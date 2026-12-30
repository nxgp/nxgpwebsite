import { describe, expect, it } from 'vitest'
import { backoffSeconds, DEFAULT_RETRY_POLICY, shouldGiveUp, type RetryPolicy } from './retry'

describe('DEFAULT_RETRY_POLICY', () => {
  it('is 5 attempts, 30 s doubled, capped at 15 min, with 10% jitter', () => {
    expect(DEFAULT_RETRY_POLICY).toEqual({ maxAttempts: 5, baseSeconds: 30, capSeconds: 900, jitterRatio: 0.1 })
  })
})

describe('backoffSeconds', () => {
  const none = () => 0

  it('doubles from the base: 30, 60, 120, 240, 480 s', () => {
    expect([1, 2, 3, 4, 5].map((n) => backoffSeconds(n, DEFAULT_RETRY_POLICY, none))).toEqual([30, 60, 120, 240, 480])
  })

  it('stops growing at the cap', () => {
    expect(backoffSeconds(6, DEFAULT_RETRY_POLICY, none)).toBe(900)
    expect(backoffSeconds(7, DEFAULT_RETRY_POLICY, none)).toBe(900)
    expect(backoffSeconds(60, DEFAULT_RETRY_POLICY, none)).toBe(900)
  })

  it('adds jitter between 0 and 10%, rounded', () => {
    expect(backoffSeconds(1, DEFAULT_RETRY_POLICY, () => 0)).toBe(30)
    expect(backoffSeconds(1, DEFAULT_RETRY_POLICY, () => 0.5)).toBe(32) // 31.5 rounds up
    expect(backoffSeconds(1, DEFAULT_RETRY_POLICY, () => 0.999999)).toBe(33)
    expect(backoffSeconds(4, DEFAULT_RETRY_POLICY, () => 0.999999)).toBe(264)
    for (let i = 0; i < 200; i++) {
      const s = backoffSeconds(3, DEFAULT_RETRY_POLICY)
      expect(s).toBeGreaterThanOrEqual(120)
      expect(s).toBeLessThanOrEqual(132)
    }
  })

  it('is at least 1 second', () => {
    const tiny: RetryPolicy = { maxAttempts: 3, baseSeconds: 0, capSeconds: 0, jitterRatio: 0 }
    expect(backoffSeconds(1, tiny, none)).toBe(1)
    expect(backoffSeconds(1, { ...tiny, baseSeconds: 0.2, capSeconds: 5 }, none)).toBe(1)
  })

  it('treats an attempt below 1 as the first', () => {
    expect(backoffSeconds(0, DEFAULT_RETRY_POLICY, none)).toBe(30)
  })

  it('follows a custom policy', () => {
    const fast: RetryPolicy = { maxAttempts: 2, baseSeconds: 1, capSeconds: 4, jitterRatio: 0 }
    expect([1, 2, 3, 4].map((n) => backoffSeconds(n, fast, none))).toEqual([1, 2, 4, 4])
  })
})

describe('shouldGiveUp', () => {
  it('is false before the last attempt and true from it on', () => {
    expect([1, 2, 3, 4].map((n) => shouldGiveUp(n, DEFAULT_RETRY_POLICY))).toEqual([false, false, false, false])
    expect(shouldGiveUp(5, DEFAULT_RETRY_POLICY)).toBe(true)
    expect(shouldGiveUp(6, DEFAULT_RETRY_POLICY)).toBe(true)
  })
})
