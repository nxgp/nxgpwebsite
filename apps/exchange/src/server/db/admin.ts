import 'server-only'
import { createClient } from '@supabase/supabase-js'
import type { Database } from './database.types'
import type { Db } from './types'

// Same rule as the job names the database accepts (app.current_actor).
const JOB_NAME = /^[a-z][a-z0-9_.:-]{0,63}$/

/**
 * A Supabase client with the SECRET key, which bypasses RLS. Only the jobs
 * module (src/server/jobs) may import this file; the lint rule in
 * .oxlintrc.json enforces it. Never use it in Scout or any user-facing code:
 * those act as the signed-in user through createServerSupabase().
 *
 * `jobName` becomes the x-nxgp-job header, so everything the job writes is
 * audited as ('system', jobName). Read from SUPABASE_URL and SUPABASE_SECRET_KEY
 * when called, never at import or build time. Errors name variables, not values.
 */
export function createJobsSupabase(jobName: string, env: Record<string, string | undefined> = process.env): Db {
  if (!JOB_NAME.test(jobName)) {
    throw new Error('Job name must match ^[a-z][a-z0-9_.:-]{0,63}$.')
  }

  const url = env.SUPABASE_URL?.trim() ?? ''
  const secretKey = env.SUPABASE_SECRET_KEY?.trim() ?? ''
  const missing = [!url && 'SUPABASE_URL', !secretKey && 'SUPABASE_SECRET_KEY'].filter(Boolean)
  if (missing.length > 0) {
    throw new Error(
      `Exchange jobs are not configured: set ${missing.join(' and ')} (see apps/exchange/.env.example).`,
    )
  }
  if (!URL.canParse(url)) {
    // Don't echo the value: a misplaced key could end up in this variable.
    throw new Error('Exchange jobs are not configured: SUPABASE_URL is not a valid URL.')
  }
  if (secretKey.startsWith('sb_publishable_')) {
    throw new Error('SUPABASE_SECRET_KEY holds a publishable key. Set the secret key (see apps/exchange/.env.example).')
  }

  return createClient<Database>(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { 'x-nxgp-job': jobName } },
  })
}
