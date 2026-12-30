// Signs and checks the short-lived requests between the database, the jobs-kick
// Edge Function and the worker. Web Crypto only, so the same file runs in Node
// and in Deno. The Edge Function keeps a byte-identical copy
// (supabase/functions/jobs-kick/signature.ts) because it can't import from
// src/ when deployed; signature.test.ts fails if the two differ.
//
// A signature is the lowercase hex HMAC-SHA256, under a shared secret, of
//   v1:<purpose>:<unix seconds>
// Purposes: 'jobs-kick' (database to kicker) and 'jobs-worker' (kicker to
// worker). Binding the purpose stops one signature being replayed as the other.

const encoder = new TextEncoder()
const TIMESTAMP = /^\d{1,12}$/
const SIGNATURE = /^[0-9a-f]{64}$/

function importKey(secret: string, usage: 'sign' | 'verify'): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    usage,
  ])
}

/** The signature for `purpose` at unix time `ts` (seconds), as 64 lowercase hex characters. */
export async function sign(secret: string, purpose: string, ts: number | string): Promise<string> {
  const mac = await globalThis.crypto.subtle.sign(
    'HMAC',
    await importKey(secret, 'sign'),
    encoder.encode(`v1:${purpose}:${ts}`),
  )
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * True if `sigHeader` is the signature for `purpose` and `tsHeader`, and
 * `tsHeader` is within `skewSeconds` of `nowSeconds` (either side). Any
 * malformed, missing or stale input is false, never an error. The comparison
 * is Web Crypto's own, which is constant time.
 */
export async function verify(
  secret: string,
  purpose: string,
  tsHeader: string | null | undefined,
  sigHeader: string | null | undefined,
  nowSeconds: number,
  skewSeconds = 120,
): Promise<boolean> {
  if (!secret || !tsHeader || !sigHeader) return false
  if (!TIMESTAMP.test(tsHeader) || !SIGNATURE.test(sigHeader)) return false
  if (Math.abs(nowSeconds - Number(tsHeader)) > skewSeconds) return false

  const bytes = new Uint8Array(32)
  for (let i = 0; i < 32; i++) bytes[i] = parseInt(sigHeader.slice(i * 2, i * 2 + 2), 16)
  return globalThis.crypto.subtle.verify(
    'HMAC',
    await importKey(secret, 'verify'),
    bytes,
    encoder.encode(`v1:${purpose}:${tsHeader}`),
  )
}
