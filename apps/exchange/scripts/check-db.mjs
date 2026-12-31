/**
 * Everything the database CI job checks, against the local Supabase stack:
 *
 *   pnpm --filter exchange db:start     (once; needs Docker)
 *   pnpm --filter exchange check:db
 *
 * 1. config:      the Data API exposes only `public` and `graphql_public`
 *                  (so `jobs`, `pgmq`, `cron` and `net` are never reachable)
 * 2. reset:       drop everything and rebuild from supabase/migrations alone
 * 3. lint:        plpgsql_check over the user-defined schemas, `jobs` included
 *                  (no --schema: the CLI skips extension and Supabase ones)
 * 4. security:    Supabase's security advisors (RLS, exposed functions, ...)
 * 5. pgtap:       supabase/tests, including the RLS isolation tests
 * 6. types:       generated types match src/server/db/database.types.ts
 * 7. integration: the service layer and the background jobs through real
 *                  Auth, PostgREST, RLS and pgmq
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

/** Copies `text`, calling `visit(text, i)` at each character outside a string. It returns the next index to read, or -1 to copy this character. */
function outsideStrings(text, visit) {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"') {
      let j = i + 1
      while (text[j] !== '"') {
        if (j >= text.length) throw new Error('config.jsonc: a string is never closed')
        j += text[j] === '\\' ? 2 : 1
      }
      out += text.slice(i, j + 1)
      i = j
      continue
    }
    const next = visit(text, i)
    if (next === -1) out += text[i]
    else i = next
  }
  return out
}

/**
 * Parses supabase/config.jsonc: drops comments and trailing commas, never
 * inside a string (so the https:// in a string survives), then JSON.parse.
 */
function parseJsonc(text) {
  const noComments = outsideStrings(text, (t, i) => {
    if (t[i] === '/' && t[i + 1] === '/') {
      while (i + 1 < t.length && t[i + 1] !== '\n') i++
      return i
    }
    if (t[i] === '/' && t[i + 1] === '*') {
      const end = t.indexOf('*/', i + 2)
      if (end === -1) throw new Error('config.jsonc: a /* comment is never closed')
      return end + 1
    }
    return -1
  })
  const noTrailingCommas = outsideStrings(noComments, (t, i) => {
    if (t[i] !== ',') return -1
    let j = i + 1
    while (/\s/.test(t[j] ?? '')) j++
    return t[j] === '}' || t[j] === ']' ? i : -1
  })
  return JSON.parse(noTrailingCommas)
}

const supabase = (step, args, opts) => run(step, bin('supabase'), [...args, '--agent', 'no'], opts)

console.log('\ncheck-db: config: exposed API schemas')
const schemas = parseJsonc(readFileSync(path.join(root, 'supabase', 'config.jsonc'), 'utf8')).api?.schemas
if (JSON.stringify(schemas) !== JSON.stringify(['public', 'graphql_public'])) {
  console.error(
    `check-db: FAIL: supabase/config.jsonc api.schemas must be exactly ["public","graphql_public"]; found ${JSON.stringify(schemas)}.`,
  )
  process.exit(1)
}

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
