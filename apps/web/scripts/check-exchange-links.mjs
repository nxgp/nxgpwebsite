/**
 * Checks the built site against the `exchange` flag (VITE_EXCHANGE_ENABLED).
 *
 *   node scripts/check-exchange-links.mjs --expect=off   (default)
 *   node scripts/check-exchange-links.mjs --expect=on
 *
 * Run after `pnpm run build`. It looks at what the build emitted, not the
 * source:
 *   off: no prerendered page links to /exchange or carries the Exchange nav
 *        element, and the sitemap has no /exchange URL.
 *   on:  the home page has both the desktop and the drawer Exchange tab.
 *
 * It matches the /exchange href and the data-nav="exchange" marker only, so
 * ordinary copy that says "exchange" can't trip it.
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(root, 'dist')

const arg = process.argv.find((a) => a.startsWith('--expect='))
const expect = arg ? arg.slice('--expect='.length) : 'off'
if (expect !== 'on' && expect !== 'off') {
  console.error(`check-exchange-links: --expect must be "on" or "off", got "${expect}"`)
  process.exit(2)
}
if (!existsSync(path.join(dist, 'index.html'))) {
  console.error('check-exchange-links: dist/index.html not found. Run the build first.')
  process.exit(2)
}

// href="/exchange", "/exchange/...", "/exchange?...", "/exchange#..." or the
// same on https://nxgp.io (any quote style).
const LINK = /href\s*=\s*["']?(?:https?:\/\/(?:www\.)?nxgp\.io)?\/exchange(?=[/?#"'\s>]|$)/gi
const NAV = /data-nav\s*=\s*["']?exchange\b/gi

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) yield* walk(p)
    else yield p
  }
}

const count = (re, text) => text.match(re)?.length ?? 0
const rel = (p) => path.relative(dist, p)

const hits = []
let pages = 0
for (const file of walk(dist)) {
  if (!file.endsWith('.html')) continue
  pages++
  const html = readFileSync(file, 'utf8')
  const links = count(LINK, html)
  const navs = count(NAV, html)
  if (links || navs) hits.push({ file: rel(file), links, navs })
}

const sitemap = path.join(dist, 'sitemap.xml')
const sitemapHit = existsSync(sitemap) && /<loc>[^<]*\/exchange(?:[/?#][^<]*)?<\/loc>/i.test(readFileSync(sitemap, 'utf8'))

const fail = (msg) => {
  console.error(`check-exchange-links: FAIL (expect=${expect}): ${msg}`)
  process.exit(1)
}

if (expect === 'off') {
  if (hits.length) {
    fail(hits.map((h) => `${h.file} (${h.links} link(s), ${h.navs} nav element(s))`).join('; '))
  }
  if (sitemapHit) fail('sitemap.xml lists an /exchange URL')
  console.log(`check-exchange-links: ok (expect=off): ${pages} pages, no /exchange links or nav elements`)
} else {
  const home = hits.find((h) => h.file === 'index.html')
  // desktop nav + mobile drawer
  if (!home || home.links < 2 || home.navs < 2) {
    fail(`index.html should have the Exchange tab in the desktop nav and the drawer, found ${home ? `${home.links} link(s), ${home.navs} nav element(s)` : 'none'}`)
  }
  if (sitemapHit) fail('sitemap.xml lists an /exchange URL (the Exchange is not part of this sitemap)')
  console.log(`check-exchange-links: ok (expect=on): ${hits.length} of ${pages} pages carry the Exchange tab`)
}
