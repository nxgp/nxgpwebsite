/**
 * Checks the Vercel microfrontends routing config (apps/web/microfrontends.json).
 *
 *   node scripts/check-microfrontends.mjs
 *
 * Static: needs no build. It checks that:
 *   - the marketing project is the default app (no routing, has a fallback),
 *   - the Exchange app owns /exchange and /exchange/:path*, with no flag on
 *     the group (gating stays in the Exchange's proxy.ts),
 *   - every routed path stays under /exchange,
 *   - apps/exchange stays unwrapped: basePath '/exchange' kept, no
 *     withMicrofrontends, no @vercel/microfrontends (the wrapper doesn't
 *     support basePath).
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Application keys must equal the Vercel project names.
const DEFAULT_APP = 'nxgpwebsite'
// Proposed name: must match the Vercel project created for apps/exchange.
const EXCHANGE_APP = 'nxgp-exchange'
const SCHEMA = 'https://openapi.vercel.sh/microfrontends.json'
const REQUIRED_PATHS = ['/exchange', '/exchange/:path*']

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const exchangeRoot = path.resolve(root, '..', 'exchange')
const configPath = path.join(root, 'microfrontends.json')

function fail(msg) {
  console.error(`check-microfrontends: FAIL: ${msg}`)
  process.exit(1)
}

if (!existsSync(configPath)) {
  console.error('check-microfrontends: apps/web/microfrontends.json not found.')
  process.exit(2)
}
let config
try {
  config = JSON.parse(readFileSync(configPath, 'utf8'))
} catch (e) {
  console.error(`check-microfrontends: microfrontends.json is not valid JSON: ${e.message}`)
  process.exit(2)
}

if (config.$schema !== SCHEMA) fail(`$schema must be ${SCHEMA}`)

const apps = config.applications ?? {}
const names = Object.keys(apps).sort()
const expected = [DEFAULT_APP, EXCHANGE_APP].sort()
if (names.length !== 2 || names.join() !== expected.join()) {
  fail(`applications must be exactly ${expected.join(' and ')}, got ${names.join(', ') || 'none'}`)
}

const def = apps[DEFAULT_APP]
if (def.routing) fail(`${DEFAULT_APP} is the default app and must have no routing`)
if (!def.development?.fallback) fail(`${DEFAULT_APP} needs a non-empty development.fallback`)

const groups = apps[EXCHANGE_APP].routing
if (!Array.isArray(groups) || groups.length === 0) fail(`${EXCHANGE_APP} needs routing`)
const paths = groups.flatMap((g) => g.paths ?? [])
for (const p of REQUIRED_PATHS) {
  if (!paths.includes(p)) fail(`${EXCHANGE_APP} routing must include ${p}`)
}
if (groups.some((g) => 'flag' in g)) {
  fail('no path group may have a flag: gating stays in the Exchange proxy.ts')
}
for (const p of paths) {
  if (p !== '/exchange' && !p.startsWith('/exchange/')) {
    fail(`routed path ${p} is outside /exchange`)
  }
}

// apps/exchange stays unwrapped (basePath is not supported by withMicrofrontends).
const nextConfig = readFileSync(path.join(exchangeRoot, 'next.config.ts'), 'utf8')
const exchangePkg = readFileSync(path.join(exchangeRoot, 'package.json'), 'utf8')
if (!/basePath:\s*['"]\/exchange['"]/.test(nextConfig)) {
  fail("apps/exchange/next.config.ts must keep basePath: '/exchange'")
}
if (nextConfig.includes('withMicrofrontends')) {
  fail('apps/exchange/next.config.ts must not use withMicrofrontends (it does not support basePath)')
}
if (exchangePkg.includes('@vercel/microfrontends')) {
  fail('apps/exchange must not depend on @vercel/microfrontends')
}

console.log(
  `check-microfrontends: ok: /exchange and /exchange/:path* route to ${EXCHANGE_APP}; ${DEFAULT_APP} is the default app`,
)
