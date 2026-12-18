import 'server-only'

export type SupabaseEnv = {
  url: string
  publishableKey: string
}

/**
 * The Exchange's own Supabase project (never the marketing site's). Read when a
 * client is created, not at import or build time, so the build and the
 * flag-off 404 never depend on these being set. See apps/exchange/.env.example.
 */
export function readSupabaseEnv(env: Record<string, string | undefined> = process.env): SupabaseEnv {
  const url = env.SUPABASE_URL?.trim() ?? ''
  const publishableKey = env.SUPABASE_PUBLISHABLE_KEY?.trim() ?? ''

  const missing = [
    !url && 'SUPABASE_URL',
    !publishableKey && 'SUPABASE_PUBLISHABLE_KEY',
  ].filter(Boolean)
  if (missing.length > 0) {
    throw new Error(
      `Exchange Supabase is not configured: set ${missing.join(' and ')} (see apps/exchange/.env.example).`,
    )
  }
  if (!URL.canParse(url)) {
    // Don't echo the value: a misplaced key could end up in this variable.
    throw new Error('Exchange Supabase is not configured: SUPABASE_URL is not a valid URL.')
  }
  return { url, publishableKey }
}
