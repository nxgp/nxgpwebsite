/**
 * Checks the built Exchange against the `exchange` flag (EXCHANGE_ENABLED) on a
 * real server, not just the proxy in isolation.
 *
 *   pnpm --filter exchange run check:flag    (after `pnpm --filter exchange build`)
 *
 * It starts `next start` twice:
 *   flag unset: every path under /exchange, nested, API and asset paths
 *               included, answers 404 with no page content and a noindex header.
 *               The jobs worker route too, even with JOBS_WORKER_SECRET set and
 *               a correctly signed request, so the flag guard alone blocks it.
 *   flag on:    /exchange answers 200 with the page and the three entry points
 *               in the body. Each app shell preview (/exchange/shells/*) answers
 *               200 with its skip link, main region, nav and Ask Scout, without
 *               the public entry points; an unknown shell page answers 404.
 *               The jobs worker route (POST only) answers an
 *               unsigned POST with 401 and an empty body, and GET with 405. A
 *               correctly signed POST gets 503, not 401: the signature passed
 *               and only the blank Supabase variables stopped it. That ties
 *               the helper's signing to src/server/jobs/signature.ts.
 */
import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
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
  ['GET', '/exchange/sign-in'],
  ['GET', '/exchange/shells/client'],
  ['GET', '/exchange/shells/developer/opportunities'],
  ['GET', '/exchange/shells/ops?state=error'],
  ['GET', '/exchange/api/health'],
  ['POST', '/exchange/api/briefs'],
  ['POST', '/exchange/api/jobs/worker'],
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

async function withServer(flag, fn, extraEnv = {}) {
  const port = await freePort()
  const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1', ...extraEnv }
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

// The jobs-kick signature (src/server/jobs/signature.ts): HMAC-SHA256, as hex,
// of `v1:<purpose>:<unix seconds>`, sent in two headers. The secret is a fake.
const FAKE_WORKER_SECRET = 'check-flag-fake-worker-secret-not-real'
function signedWorkerHeaders() {
  const timestamp = String(Math.floor(Date.now() / 1000))
  const signature = createHmac('sha256', FAKE_WORKER_SECRET).update(`v1:jobs-worker:${timestamp}`).digest('hex')
  return { 'x-nxgp-jobs-timestamp': timestamp, 'x-nxgp-jobs-signature': signature }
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

  // With the secret set and a valid signature, only the flag stands between the
  // request and the worker. It must still look like a page that doesn't exist.
  const signed = await fetch(base + '/exchange/api/jobs/worker', {
    method: 'POST',
    headers: { ...signedWorkerHeaders(), 'content-type': 'application/json' },
    body: '{}',
    redirect: 'manual',
  })
  const signedBody = await signed.text()
  check(signed.status === 404, `flag unset: signed POST /exchange/api/jobs/worker returned ${signed.status}, want 404`)
  check(signedBody === 'Not found', 'flag unset: signed POST /exchange/api/jobs/worker body is not "Not found"')
  check(
    signed.headers.get('x-robots-tag') === 'noindex, nofollow',
    'flag unset: signed POST /exchange/api/jobs/worker is missing X-Robots-Tag',
  )
}, {
  JOBS_WORKER_SECRET: FAKE_WORKER_SECRET,
  // Blank here too, so a broken flag guard could never reach a real database.
  SUPABASE_URL: '',
  SUPABASE_SECRET_KEY: '',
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

  // The worker route. With the flag on and its secret set, a request with no
  // signature is refused with an empty body, and only POST is routed.
  const unsigned = await fetch(base + '/exchange/api/jobs/worker', { method: 'POST', body: '{}', redirect: 'manual' })
  check(unsigned.status === 401, `flag on: unsigned POST /exchange/api/jobs/worker returned ${unsigned.status}, want 401`)
  check((await unsigned.text()) === '', 'flag on: unsigned POST /exchange/api/jobs/worker has a body, want empty')
  const wrongMethod = await fetch(base + '/exchange/api/jobs/worker', { redirect: 'manual' })
  check(wrongMethod.status === 405, `flag on: GET /exchange/api/jobs/worker returned ${wrongMethod.status}, want 405`)

  // A correctly signed request gets past the signature check and stops at the
  // blank Supabase variables (503, no worker run). 401 here means the helper's
  // signature no longer matches src/server/jobs/signature.ts.
  const signed = await fetch(base + '/exchange/api/jobs/worker', {
    method: 'POST',
    headers: { ...signedWorkerHeaders(), 'content-type': 'application/json' },
    body: '{}',
    redirect: 'manual',
  })
  check(signed.status === 503, `flag on: signed POST /exchange/api/jobs/worker returned ${signed.status}, want 503`)
  check((await signed.text()) === '', 'flag on: signed POST /exchange/api/jobs/worker has a body, want empty')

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
}, {
  JOBS_WORKER_SECRET: FAKE_WORKER_SECRET,
  // Blank, not unset: `next start` would fill unset ones from a local .env.local.
  SUPABASE_URL: '',
  SUPABASE_SECRET_KEY: '',
})

if (failures.length) {
  console.error(`check-flag: FAIL\n  ${failures.join('\n  ')}`)
  process.exit(1)
}
console.log(
  `check-flag: ok: flag unset 404s ${OFF_PATHS.length} paths and a signed worker request; flag on serves /exchange with the entry points and ${SHELLS.length} shell pages, refuses unsigned jobs worker calls and, for a correctly signed one, gets past the signature to 503`,
)
