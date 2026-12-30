import 'server-only'

/**
 * The key the worker route accepts signatures under. Unset or blank is null:
 * the route then answers 404 as if it didn't exist (Production, where jobs
 * aren't configured). Read per request, never at import or build time. The
 * secret key and URL are read by src/server/db/admin.ts. See .env.example.
 */
export function readWorkerSecret(env: Record<string, string | undefined> = process.env): string | null {
  const secret = env.JOBS_WORKER_SECRET?.trim()
  return secret ? secret : null
}
