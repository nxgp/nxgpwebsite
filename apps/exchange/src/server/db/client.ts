import 'server-only'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import type { Database } from './database.types'
import { readSupabaseEnv } from './env'
import type { Db } from './types'

/**
 * The Supabase client for the current request, acting as the signed-in user
 * from the session cookies (or as nobody, if there is no session). Use it in
 * route handlers, server actions and server components, then pass it to the
 * service layer:
 *
 *   const db = await createServerSupabase()
 *   const org = await createOrganization(db, { name })
 *
 * It uses the publishable key, so RLS decides what the user can see and do.
 * Create one per request; never share one between requests. Sign-in and
 * session refresh come with NXGP-21.
 */
export async function createServerSupabase(): Promise<Db> {
  const { url, publishableKey } = readSupabaseEnv()
  const cookieStore = await cookies()

  return createServerClient<Database>(url, publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll()
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options)
          }
        } catch {
          // Server components can't set cookies. The session refresh that
          // needs this happens in the proxy once NXGP-21 adds sign-in.
        }
      },
    },
  })
}
