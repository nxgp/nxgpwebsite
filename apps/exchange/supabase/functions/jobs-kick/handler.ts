// The jobs-kick Edge Function's logic, in plain Web APIs (no Deno globals) so
// vitest can run it. index.ts wires it to Deno.serve.
//
// The database asks this function to run the worker, because only this
// function holds the host's automation-bypass secret; the database never does
// (pg_net's request queue is readable by every login role). Two keys:
//   JOBS_KICK_SECRET    database -> here, signed purpose 'jobs-kick'
//   JOBS_WORKER_SECRET  here -> worker, signed purpose 'jobs-worker'
// It can't be turned into a general proxy: the target comes from this
// function's own secrets and must be the worker route, the call is a POST with
// an empty body, nothing from the incoming request is forwarded, redirects are
// not followed, and only the worker's status code is returned.
import { sign, verify } from './signature.ts'

const WORKER_PATH = '/exchange/api/jobs/worker'
const SKEW_SECONDS = 120
// Timeouts nest: the worker has an 8 s budget and claims nothing new in its last
// 3 s, this gives up on it after 10 s, and pg_net (jobs.kick_worker) waits 15 s
// for this function.
const TIMEOUT_MS = 10_000

const empty = (status: number, headers?: Record<string, string>) => new Response(null, { status, headers })

/** A value without the newline or spaces a paste can add; blank is missing. */
const trimmed = (value: string | undefined) => value?.trim() || undefined

/** The worker URL, if it is https, its path is exactly the worker route and it has nothing extra; else null. */
function workerUrl(value: string | undefined): string | null {
  // With an exact path, a ?, # or @ can only start a query, a fragment or user
  // info. Checked on the raw value, because URL reports empty ones as absent.
  if (!value || /[?#@]/.test(value) || !URL.canParse(value)) return null
  const url = new URL(value)
  return url.protocol === 'https:' && url.pathname === WORKER_PATH ? value : null
}

export async function handleKick(
  req: Request,
  env: Record<string, string | undefined>,
  fetchImpl: typeof fetch,
  now: () => number = Date.now,
): Promise<Response> {
  if (req.method !== 'POST') return empty(405, { allow: 'POST' })

  // The database trims Vault's copy of this key the same way (jobs.kick_worker).
  const kickSecret = trimmed(env.JOBS_KICK_SECRET)
  if (!kickSecret) {
    console.error('jobs-kick: JOBS_KICK_SECRET is not set')
    return empty(503)
  }

  const inbound = await verify(
    kickSecret,
    'jobs-kick',
    req.headers.get('x-nxgp-jobs-timestamp'),
    req.headers.get('x-nxgp-jobs-signature'),
    Math.floor(now() / 1000),
    SKEW_SECONDS,
  )
  if (!inbound) return empty(401)

  const url = workerUrl(trimmed(env.JOBS_WORKER_URL))
  const workerSecret = trimmed(env.JOBS_WORKER_SECRET)
  const bypass = trimmed(env.VERCEL_PROTECTION_BYPASS)
  if (!url || !workerSecret || !bypass) {
    const bad = [
      !url && 'JOBS_WORKER_URL (an https URL with the path exactly /exchange/api/jobs/worker, and no query, fragment or user)',
      !workerSecret && 'JOBS_WORKER_SECRET',
      !bypass && 'VERCEL_PROTECTION_BYPASS',
    ].filter(Boolean)
    console.error(`jobs-kick: not configured: ${bad.join(', ')}`)
    return empty(503)
  }

  const ts = String(Math.floor(now() / 1000))
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        'content-type': 'application/json',
        'x-vercel-protection-bypass': bypass,
        'x-nxgp-jobs-timestamp': ts,
        'x-nxgp-jobs-signature': await sign(workerSecret, 'jobs-worker', ts),
      },
      body: '{}',
    })
    await res.body?.cancel().catch(() => {}) // the worker's body is never read or returned
    return new Response(JSON.stringify({ worker_status: res.status }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  } catch (error) {
    const name = error instanceof Error || error instanceof DOMException ? error.name : 'Error'
    if (name === 'TimeoutError' || name === 'AbortError') {
      console.error('jobs-kick: the worker did not answer in time')
      return empty(504)
    }
    console.error(`jobs-kick: the worker call failed (${name})`)
    return empty(502)
  }
}
