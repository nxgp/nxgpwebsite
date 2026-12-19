// Prefixed ULIDs, so logs read like sentences (spec section 13).
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ' // Crockford base32

export type IdPrefix = 'aic' | 'aud'

export function ulid(now: number = Date.now()): string {
  let time = ''
  let remaining = now
  for (let i = 0; i < 10; i++) {
    time = ALPHABET[remaining % 32] + time
    remaining = Math.floor(remaining / 32)
  }
  // 256 is a multiple of 32, so `% 32` adds no bias.
  const random = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => ALPHABET[b % 32])
  return time + random.join('')
}

export function newId(prefix: IdPrefix, now?: number): string {
  return `${prefix}_${ulid(now)}`
}
