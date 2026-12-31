/**
 * Checks the built Exchange against the `exchange` flag (EXCHANGE_ENABLED) on a
 * real server, not just the proxy in isolation.
 *
 *   pnpm --filter exchange run check:flag    (after `pnpm --filter exchange build`)
 *
 * It starts `next start` twice:
 *   flag unset: every path under /exchange, nested, API and asset paths
 *               included, answers 404 with no page content and a noindex header.
 *   flag on:    /exchange answers 200 with the page and the three entry points
 *               in the body. Each app shell preview (/exchange/shells/*) answers
 *               200 with its skip link, main region, nav and Ask Scout, without
 *               the public entry points; an unknown shell page answers 404.
 *               /exchange/talent (NXGP-40) serves its sample list, and filters by URL.
 *               Each card links to a profile (NXGP-36) without the search or filters; a
 *               profile answers 200, and an unknown one is a real 404.
 */
import { spawn } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const nextBin = createRequire(import.meta.url).resolve('next/dist/bin/next')

if (!existsSync(path.join(root, '.next', 'BUILD_ID'))) {
  console.error('check-flag: no build found. Run `pnpm --filter exchange build` first.')
  process.exit(2)
}

const OFF_PATHS = [
  ['GET', '/exchange'],
  ['GET', '/exchange?x=1'],
  ['GET', '/exchange/talent'],
  ['GET', '/exchange/talent/abc/edit'],
  ['GET', '/exchange/talent/ilse-varnholt'],
  ['GET', '/exchange/sign-in'],
  ['GET', '/exchange/shells/client'],
  ['GET', '/exchange/shells/developer/opportunities'],
  ['GET', '/exchange/shells/ops?state=error'],
  ['GET', '/exchange/api/health'],
  ['POST', '/exchange/api/briefs'],
]
// A real asset from this build, so the check covers static files too.
const chunk = readdirSync(path.join(root, '.next', 'static', 'chunks')).find((f) => f.endsWith('.js'))
if (!chunk) {
  console.error('check-flag: no .js chunk in .next/static/chunks. Rebuild the Exchange.')
  process.exit(2)
}
OFF_PATHS.push(['GET', `/exchange/_next/static/chunks/${chunk}`])

// The temporary app shell previews (NXGP-20): remove with src/app/shells/ before launch.
const SHELLS = [
  { path: '/exchange/shells/client', nav: 'Exchange' },
  { path: '/exchange/shells/client/new-brief?state=loading', nav: 'Exchange' },
  { path: '/exchange/shells/developer', nav: 'Developer app' },
  { path: '/exchange/shells/developer/earnings?state=error', nav: 'Developer app' },
  { path: '/exchange/shells/ops', nav: 'Nx Ops' },
  { path: '/exchange/shells/ops/placements', nav: 'Nx Ops' },
]

const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })

async function withServer(flag, fn) {
  const port = await freePort()
  const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1' }
  // '' rather than deleting it: `next start` loads .env.local, which only fills
  // variables that are undefined, so a local EXCHANGE_ENABLED=true can't leak in.
  env.EXCHANGE_ENABLED = flag ?? ''
  const child = spawn(process.execPath, [nextBin, 'start', '-p', String(port)], {
    cwd: root,
    env,
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  const base = `http://localhost:${port}`
  try {
    for (let i = 0; ; i++) {
      try {
        await fetch(base)
        break
      } catch {
        if (i > 100) throw new Error(`server on ${base} did not start`)
        await new Promise((r) => setTimeout(r, 200))
      }
    }
    await fn(base)
  } finally {
    child.kill()
  }
}

const failures = []
const check = (ok, msg) => {
  if (!ok) failures.push(msg)
}

await withServer(undefined, async (base) => {
  for (const [method, p] of OFF_PATHS) {
    const res = await fetch(base + p, { method, redirect: 'manual' })
    const body = await res.text()
    check(res.status === 404, `flag unset: ${method} ${p} returned ${res.status}, want 404`)
    check(body === 'Not found', `flag unset: ${method} ${p} body has page content`)
    check(
      res.headers.get('x-robots-tag') === 'noindex, nofollow',
      `flag unset: ${method} ${p} is missing X-Robots-Tag`,
    )
  }
})

await withServer('true', async (base) => {
  const res = await fetch(base + '/exchange', { redirect: 'manual' })
  check(res.status === 200, `flag on: GET /exchange returned ${res.status}, want 200`)
  const body = await res.text()
  check(body.includes('Nx Exchange'), 'flag on: GET /exchange has no page content')
  for (const label of ['Apply as a developer', 'Sign in', 'Post a brief']) {
    check(body.includes(`>${label}</a>`), `flag on: GET /exchange is missing the "${label}" link`)
  }
  check(
    res.headers.get('x-robots-tag') === 'noindex, nofollow',
    'flag on: GET /exchange is missing X-Robots-Tag',
  )

  for (const { path: p, nav } of SHELLS) {
    const shell = await fetch(base + p, { redirect: 'manual' })
    const html = await shell.text()
    check(shell.status === 200, `flag on: GET ${p} returned ${shell.status}, want 200`)
    check(html.includes('>Skip to content</a>'), `flag on: GET ${p} has no skip link`)
    check(html.includes('<main id="content" tabindex="-1"'), `flag on: GET ${p} has no main#content`)
    check(html.includes(`aria-label="${nav}"`), `flag on: GET ${p} has no "${nav}" nav`)
    check(html.includes('Ask Scout'), `flag on: GET ${p} has no Ask Scout launcher`)
    check(!html.includes('>Apply as a developer</a>'), `flag on: GET ${p} shows the public entry points`)
    check(
      shell.headers.get('x-robots-tag') === 'noindex, nofollow',
      `flag on: GET ${p} is missing X-Robots-Tag`,
    )
  }
  for (const p of ['/exchange/shells/developer/not-a-page', '/exchange/shells/ops/new-brief', '/exchange/shells/nope']) {
    const missing = await fetch(base + p, { redirect: 'manual' })
    await missing.text()
    check(missing.status === 404, `flag on: GET ${p} returned ${missing.status}, want 404`)
  }

  // The talent list (NXGP-40).
  const talent = await fetch(base + '/exchange/talent', { redirect: 'manual' })
  const list = await talent.text()
  const filtered = await (await fetch(base + '/exchange/talent?track=mobile')).text()
  const cards = (html) => html.split('<article').length - 1
  check(talent.status === 200, `flag on: GET /exchange/talent returned ${talent.status}, want 200`)
  check(list.includes('>Skip to content</a>') && list.includes('<main id="content"'), 'flag on: talent has no skip link or main')
  check(list.includes('Sample data.'), 'flag on: talent has no sample data notice')
  check(cards(list) > 0, 'flag on: talent has no cards')
  check(cards(filtered) > 0 && cards(filtered) < cards(list), 'flag on: a filtered talent URL does not give fewer cards')
  check(!list.includes('>Apply as a developer</a>'), 'flag on: talent shows the public entry points')
  check(talent.headers.get('x-robots-tag') === 'noindex, nofollow', 'flag on: talent is missing X-Robots-Tag')

  // The profile (NXGP-36).
  const profile = await fetch(base + '/exchange/talent/ilse-varnholt', { redirect: 'manual' })
  const page = await profile.text()
  check(profile.status === 200, `flag on: GET a profile returned ${profile.status}, want 200`)
  check(page.includes('Ilse Varnholt</h1>'), 'flag on: profile has no name')
  check(page.includes('Sample data.'), 'flag on: profile has no sample data notice')
  check(page.includes('>Skip to content</a>') && page.includes('<main id="content"'), 'flag on: profile has no skip link or main')
  check(profile.headers.get('x-robots-tag') === 'noindex, nofollow', 'flag on: profile is missing X-Robots-Tag')

  // A card's link carries the handle and nothing from the search or filters.
  const searched = await (await fetch(base + '/exchange/talent?q=react+budget&max=200')).text()
  const links = [...searched.matchAll(/<h2[^>]*><a [^>]*href="([^"]*)"/g)].map((m) => m[1])
  check(links.length > 0, 'flag on: the talent cards have no profile links')
  check(
    links.every((href) => /^\/exchange\/talent\/[a-z0-9-]+$/.test(href)),
    `flag on: a card link is not a bare profile path: ${links.join(' ')}`,
  )

  for (const p of ['/exchange/talent/nobody-here', '/exchange/talent/abc/edit']) {
    const missing = await fetch(base + p, { redirect: 'manual' })
    const html = await missing.text()
    check(missing.status === 404, `flag on: GET ${p} returned ${missing.status}, want 404`)
    check(missing.headers.get('x-robots-tag') === 'noindex, nofollow', `flag on: GET ${p} is missing X-Robots-Tag`)
    if (p.endsWith('nobody-here')) {
      // Next answers notFound() with an empty shell and the page as data, which the browser draws.
      check(html.includes("This profile isn't available"), `flag on: GET ${p} does not say the profile isn't available`)
      check(html.includes('<title>Profile not available · Nx Exchange</title>'), `flag on: GET ${p} has the wrong title`)
    }
  }
})

if (failures.length) {
  console.error(`check-flag: FAIL\n  ${failures.join('\n  ')}`)
  process.exit(1)
}
console.log(
  `check-flag: ok: flag unset 404s ${OFF_PATHS.length} paths; flag on serves /exchange with the entry points, ${SHELLS.length} shell pages, the talent list and a profile`,
)
