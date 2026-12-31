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
 *               /exchange/trust answers 200 with its heading and social tags, marked as current.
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
  ['GET', '/exchange/trust'],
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
  const h1 = body.match(/<h1\b[^>]*>(.*?)<\/h1>/)?.[1].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ')
  check(h1 === 'Vetted contract developers. Backed by NXGP.', `flag on: GET /exchange h1 is "${h1}"`)
  const form = body.match(/<form\b[^>]*>/)?.[0] ?? ''
  check(
    form.includes('method="get"') && form.includes('action="/exchange/talent"'),
    'flag on: GET /exchange has no GET search form to /exchange/talent',
  )
  check(/<input\b[^>]*\sname="q"/.test(body), 'flag on: GET /exchange has no "q" search input')
  for (const label of ['Apply as a developer', 'Sign in', 'Post a brief']) {
    check(body.includes(`>${label}</a>`), `flag on: GET /exchange is missing the "${label}" link`)
  }
  check(!body.includes('Coming soon'), 'flag on: GET /exchange still says "Coming soon"')
  check(
    res.headers.get('x-robots-tag') === 'noindex, nofollow',
    'flag on: GET /exchange is missing X-Robots-Tag',
  )
  for (const [key, value] of [
    ['property="og:image"', 'https://nxgp.io/og.png'],
    ['property="og:image:width"', '1200'],
    ['property="og:image:height"', '630'],
    ['property="og:image:alt"', 'Nx Growth Partners logo'],
    ['property="og:url"', 'https://nxgp.io/exchange'],
    ['name="twitter:card"', 'summary_large_image'],
    ['name="twitter:image"', 'https://nxgp.io/og.png'],
    ['name="twitter:image:alt"', 'Nx Growth Partners logo'],
    ['name="robots"', 'noindex, nofollow'],
  ]) {
    check(body.includes(`<meta ${key} content="${value}"`), `flag on: GET /exchange meta ${key} is not "${value}"`)
  }
  // Links that leave the app must stay absolute: the base path must never be put in front of them.
  for (const href of ['https://nxgp.io/', 'https://nxgp.io/discuss-a-project', 'https://nxgp.io/privacy']) {
    check(body.includes(`href="${href}"`), `flag on: GET /exchange has no link to ${href}`)
  }
  for (const href of ['/exchange/discuss-a-project', '/exchange/privacy']) {
    check(!body.includes(`href="${href}`), `flag on: GET /exchange links to ${href}`)
  }

  // How vetting works (NXGP-39). The home page links to it but must not mark it as current.
  check(!body.includes('aria-current="page"'), 'flag on: GET /exchange marks a link as the current page')
  check(body.includes('href="/exchange/trust"'), 'flag on: GET /exchange has no link to /exchange/trust')

  const trust = await fetch(base + '/exchange/trust', { redirect: 'manual' })
  check(trust.status === 200, `flag on: GET /exchange/trust returned ${trust.status}, want 200`)
  const trustBody = await trust.text()
  const trustH1 = trustBody.match(/<h1\b[^>]*>(.*?)<\/h1>/)?.[1].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ')
  check(
    trustH1 === 'Six stages to certification. A person makes the final decision.',
    `flag on: GET /exchange/trust h1 is "${trustH1}"`,
  )
  check(
    trust.headers.get('x-robots-tag') === 'noindex, nofollow',
    'flag on: GET /exchange/trust is missing X-Robots-Tag',
  )
  for (const [key, value] of [
    ['property="og:url"', 'https://nxgp.io/exchange/trust'],
    ['property="og:title"', 'How vetting works | Nx Exchange'],
    ['property="og:image"', 'https://nxgp.io/og.png'],
    ['name="robots"', 'noindex, nofollow'],
  ]) {
    check(
      trustBody.includes(`<meta ${key} content="${value}"`),
      `flag on: GET /exchange/trust meta ${key} is not "${value}"`,
    )
  }
  const current = /<a href="\/exchange\/trust" aria-current="page"[^>]*>How vetting works<\/a>/
  check(current.test(trustBody), 'flag on: GET /exchange/trust does not mark its header link as current')
  check(
    /<footer\b.*href="\/exchange\/trust"[^>]*>How vetting works<\/a>.*<\/footer>/s.test(trustBody),
    'flag on: GET /exchange/trust has no footer link to itself',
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
})

if (failures.length) {
  console.error(`check-flag: FAIL\n  ${failures.join('\n  ')}`)
  process.exit(1)
}
console.log(
  `check-flag: ok: flag unset 404s ${OFF_PATHS.length} paths; flag on serves /exchange with the entry points and ${SHELLS.length} shell pages`,
)
