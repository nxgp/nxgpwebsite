import 'server-only'
import { isExchangeEnabled } from '../../lib/flags'
import { createJobsSupabase } from '../db/admin'
import { readWorkerSecret } from './env'
import { verify } from './signature'
import { runWorker } from './worker'

export type WorkerRequestDeps = {
  isEnabled?: () => boolean
  env?: Record<string, string | undefined>
  now?: () => number
  runWorker?: typeof runWorker
  /** Where setup problems go. Variable names only, never values. */
  log?: (message: string) => void
}

// The same answer proxy.ts gives with the flag off.
const notFound = () =>
  new Response('Not found', {
    status: 404,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow' },
  })

const empty = (status: number) => new Response(null, { status })

/**
 * POST /exchange/api/jobs/worker (the route file is only a wrapper). In order:
 *   1. flag off: 404, a second guard behind proxy.ts
 *   2. JOBS_WORKER_SECRET unset: 404, so where jobs aren't configured
 *      (Production) the route looks like it doesn't exist
 *   3. signature missing, wrong or stale: 401, empty body
 *   4. SUPABASE_URL or SUPABASE_SECRET_KEY missing or unusable: 503, empty body
 *   5. run the worker: 200 with counts only
 * The signature is the jobs-kick Edge Function's, purpose 'jobs-worker'.
 */
export async function handleWorkerRequest(req: Request, deps: WorkerRequestDeps = {}): Promise<Response> {
  const {
    isEnabled = isExchangeEnabled,
    env = process.env,
    now = Date.now,
    runWorker: run = runWorker,
    log = (message: string) => console.error(message),
  } = deps

  if (!isEnabled()) return notFound()

  const secret = readWorkerSecret(env)
  if (!secret) return notFound()

  const signed = await verify(
    secret,
    'jobs-worker',
    req.headers.get('x-nxgp-jobs-timestamp'),
    req.headers.get('x-nxgp-jobs-signature'),
    Math.floor(now() / 1000),
  )
  if (!signed) return empty(401)

  try {
    createJobsSupabase('jobs.worker', env) // fails fast, naming the variables, if the secret key isn't usable
  } catch (error) {
    log(`jobs worker: ${error instanceof Error ? error.message : 'Supabase is not configured.'}`)
    return empty(503)
  }

  try {
    const counts = await run({ dbFor: (jobName) => createJobsSupabase(jobName, env), now })
    return Response.json(
      { relayed: counts.relayed, succeeded: counts.succeeded, retried: counts.retried, dead: counts.dead },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (error) {
    log(`jobs worker: the run failed (${error instanceof Error ? error.name : 'Error'})`)
    return empty(500)
  }
}
