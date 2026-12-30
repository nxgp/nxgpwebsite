import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { sign, verify } from './signature'

const KEY = 'test-key-0123456789abcdef'
const TS = 1_700_000_000
const KICK_VECTOR = 'fabe58eb9d165fc914fefe09a96474248c2c495382cb659d8a43803f6e0954e7'
const WORKER_VECTOR = 'b7fb1e2b4bdb82f27af5903e17147b92e0d1be19e4bb4923440f620d60678280'

describe('sign', () => {
  it('matches the shared test vectors (the same ones pgTAP and the kicker use)', async () => {
    expect(await sign(KEY, 'jobs-kick', TS)).toBe(KICK_VECTOR)
    expect(await sign(KEY, 'jobs-worker', TS)).toBe(WORKER_VECTOR)
  })

  it('takes the timestamp as a number or a decimal string', async () => {
    expect(await sign(KEY, 'jobs-kick', String(TS))).toBe(KICK_VECTOR)
  })

  it('gives 64 lowercase hex characters', async () => {
    expect(await sign(KEY, 'jobs-kick', 1)).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('verify', () => {
  it('accepts a good signature at, before and after the clock, inside the skew', async () => {
    expect(await verify(KEY, 'jobs-kick', String(TS), KICK_VECTOR, TS)).toBe(true)
    expect(await verify(KEY, 'jobs-kick', String(TS), KICK_VECTOR, TS + 120)).toBe(true)
    expect(await verify(KEY, 'jobs-kick', String(TS), KICK_VECTOR, TS - 120)).toBe(true)
  })

  it('rejects a timestamp more than the skew away, on either side', async () => {
    expect(await verify(KEY, 'jobs-kick', String(TS), KICK_VECTOR, TS + 121)).toBe(false)
    expect(await verify(KEY, 'jobs-kick', String(TS), KICK_VECTOR, TS - 121)).toBe(false)
  })

  it('takes a custom skew', async () => {
    expect(await verify(KEY, 'jobs-kick', String(TS), KICK_VECTOR, TS + 10, 5)).toBe(false)
    expect(await verify(KEY, 'jobs-kick', String(TS), KICK_VECTOR, TS + 10, 10)).toBe(true)
  })

  it('rejects a wrong key, purpose or timestamp', async () => {
    expect(await verify('another-key', 'jobs-kick', String(TS), KICK_VECTOR, TS)).toBe(false)
    expect(await verify(KEY, 'jobs-worker', String(TS), KICK_VECTOR, TS)).toBe(false)
    expect(await verify(KEY, 'jobs-kick', String(TS + 1), KICK_VECTOR, TS)).toBe(false)
    expect(await verify(KEY, 'jobs-worker', String(TS), WORKER_VECTOR, TS)).toBe(true)
  })

  it('rejects one changed character of the signature', async () => {
    const flipped = (KICK_VECTOR[0] === '0' ? '1' : '0') + KICK_VECTOR.slice(1)
    expect(await verify(KEY, 'jobs-kick', String(TS), flipped, TS)).toBe(false)
  })

  it('rejects missing and malformed input without throwing', async () => {
    const bad: Array<[string | null | undefined, string | null | undefined]> = [
      [null, KICK_VECTOR],
      [String(TS), null],
      [undefined, undefined],
      ['', KICK_VECTOR],
      [String(TS), ''],
      ['abc', KICK_VECTOR],
      [' 1700000000', KICK_VECTOR],
      ['1700000000 ', KICK_VECTOR],
      ['-1700000000', KICK_VECTOR],
      ['1700000000.5', KICK_VECTOR],
      ['1'.repeat(13), KICK_VECTOR],
      [String(TS), KICK_VECTOR.toUpperCase()],
      [String(TS), KICK_VECTOR.slice(1)],
      [String(TS), KICK_VECTOR + '0'],
      [String(TS), 'z'.repeat(64)],
    ]
    for (const [ts, sig] of bad) {
      expect(await verify(KEY, 'jobs-kick', ts, sig, TS), `${ts} / ${sig}`).toBe(false)
    }
  })

  it('rejects everything when the secret is empty', async () => {
    expect(await verify('', 'jobs-kick', String(TS), KICK_VECTOR, TS)).toBe(false)
  })
})

describe('the Edge Function copy', () => {
  it('is byte-identical to this module, so the two cannot drift', () => {
    const here = readFileSync(new URL('./signature.ts', import.meta.url))
    const kicker = readFileSync(new URL('../../../supabase/functions/jobs-kick/signature.ts', import.meta.url))
    expect(kicker.equals(here)).toBe(true)
  })
})
