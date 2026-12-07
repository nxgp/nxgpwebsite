/**
 * The one Nx Exchange flag. Read on the server at request time, so changing
 * it in Vercel takes effect on the next deploy without a code change. Off
 * unless set to "true" (Vercel: on in Preview, off in Production until
 * launch). Don't add per-story flags; all Exchange work sits behind this one.
 */
export function isExchangeEnabled(): boolean {
  return process.env.EXCHANGE_ENABLED === 'true'
}
