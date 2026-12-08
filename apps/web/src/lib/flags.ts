/**
 * The one Nx Exchange flag. Read at build time, so the prerendered pages and
 * the client bundle always agree. Off unless the build sets it to "true"
 * (Vercel: off in Production until launch; on in Preview, where `/exchange` is
 * routed to the Exchange's Preview through Vercel microfrontends, see
 * `apps/web/microfrontends.json`).
 */
export const EXCHANGE_ENABLED = import.meta.env.VITE_EXCHANGE_ENABLED === 'true'

/**
 * The Exchange nav tab. Lives here, not in data/content.ts: that file feeds the
 * Nx Assistant's knowledge and the JSON-LD, which must never mention the Exchange.
 * Rendered only while the flag is on.
 */
export const exchangeLink = { label: 'Exchange', href: '/exchange' }
