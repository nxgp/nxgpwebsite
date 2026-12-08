/**
 * Everything the database CI job checks, against the local Supabase stack:
 *
 *   pnpm --filter exchange db:start     (once; needs Docker)
 *   pnpm --filter exchange check:db
 *
 * 1. reset:       drop everything and rebuild from supabase/migrations alone
 * 2. lint:        plpgsql_check over app, public and extensions
 * 3. security:    Supabase's security advisors (RLS, exposed functions, ...)
 * 4. pgtap:       supabase/tests, including the RLS isolation tests
 * 5. types:       generated types match src/server/db/database.types.ts
 * 6. integration: the service layer through real Auth, PostgREST and RLS
 *
 * Only ever talks to the local stack. The keys it reads from `supabase status`
 * are generated for the local containers.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const bin = (name) => path.join(root, 'node_modules', '.bin', name)
const TYPES_FILE = 'src/server/db/database.types.ts'

function run(step, cmd, args, { capture = false, env } = {}) {
  console.log(`\ncheck-db: ${step}`)
  const res = spawnSync(cmd, args, {
    cwd: root,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
  })
  if (res.status !== 0) {
    console.error(`check-db: FAIL at "${step}" (exit ${res.status ?? res.signal})`)
    process.exit(1)
  }
  return res.stdout
}

const supabase = (step, args, opts) => run(step, bin('supabase'), [...args, '--agent', 'no'], opts)

// The stack must already be running; starting it is slow and belongs to the caller.
const status = spawnSync(bin('supabase'), ['status', '-o', 'env', '--agent', 'no'], { cwd: root, encoding: 'utf8' })
if (status.status !== 0) {
  console.error('check-db: the local Supabase stack is not running. Start it with `pnpm --filter exchange db:start`.')
  process.exit(2)
}

supabase('reset: fresh database from migrations alone', ['db', 'reset'])
supabase('lint', ['db', 'lint', '--level', 'warning', '--fail-on', 'warning'])
supabase('security advisors', ['issues', '--type', 'security', '--severity', 'warning', '--fail-on', 'warning'])
supabase('pgtap tests', ['test', 'db'])

const generated = supabase('types: compare generated types', ['gen', 'types', 'typescript', '--schema', 'public'], {
  capture: true,
})
if (generated !== readFileSync(path.join(root, TYPES_FILE), 'utf8')) {
  console.error(`check-db: FAIL: ${TYPES_FILE} is out of date. Run \`pnpm --filter exchange db:types\` and commit it.`)
  process.exit(1)
}

// Local URL and keys for the integration tests, from `supabase status -o env`.
const vars = Object.fromEntries(
  status.stdout
    .split('\n')
    .map((line) => line.match(/^([A-Z_]+)=(.*)$/))
    .filter(Boolean)
    .map(([, k, v]) => [k, v.replace(/^"(.*)"$/, '$1')]),
)
for (const k of ['API_URL', 'PUBLISHABLE_KEY', 'SECRET_KEY']) {
  if (!vars[k]) {
    console.error(`check-db: \`supabase status -o env\` has no ${k}.`)
    process.exit(1)
  }
}
run('integration tests', bin('vitest'), ['run', '--config', 'vitest.integration.config.ts'], {
  env: {
    SUPABASE_TEST_URL: vars.API_URL,
    SUPABASE_TEST_PUBLISHABLE_KEY: vars.PUBLISHABLE_KEY,
    SUPABASE_TEST_SECRET_KEY: vars.SECRET_KEY,
  },
})

console.log('\ncheck-db: ok: migrations, lint, security advisors, pgTAP, types and integration tests all pass')
