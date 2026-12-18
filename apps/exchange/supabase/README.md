# Nx Exchange database (Supabase)

The Exchange's schema, row-level security and database tests. This is the
Exchange's own Supabase setup; the marketing site's assistant project
(`apps/web/supabase/`) is separate and is never used here.

```
supabase/
  config.jsonc   local stack settings (Supabase CLI 3, pinned in package.json)
  migrations/    the schema, in order. A fresh database is built from these alone
  tests/         pgTAP tests, including RLS isolation between organizations
```

## Local development

Needs Docker. The CLI is a devDependency, so `pnpm install` is enough.

```sh
pnpm --filter exchange db:start        # start the local stack and apply all migrations
pnpm --filter exchange db:status       # Project URL and Publishable key for apps/exchange/.env.local
pnpm --filter exchange db:reset        # rebuild the local database from migrations
pnpm --filter exchange db:test         # pgTAP tests
pnpm --filter exchange check:db        # everything CI checks (see scripts/check-db.mjs)
pnpm --filter exchange db:stop
```

The local stack listens on all interfaces and Studio has no login, so stop it
on untrusted networks.

## Adding a migration

```sh
pnpm --filter exchange db:new add_something   # creates supabase/migrations/<timestamp>_add_something.sql
pnpm --filter exchange db:reset               # apply it from scratch
pnpm --filter exchange db:types               # regenerate src/server/db/database.types.ts
pnpm --filter exchange check:db
```

Never edit a migration that has reached staging; add a new one.

Rules for every table in `public`. `tests/rls_coverage.test.sql` checks the
parts that can be checked schema-wide, for future tables too: RLS is enabled
on every table, anon has no grants, and every `security definer` function pins
its `search_path`. The rest is for review and the per-table tests.

1. `enable row level security`, with a policy for each thing each role may do.
2. Grants are explicit. New tables and functions grant nothing to `anon` or
   `authenticated` by default; grant only what the policies need. `anon` gets
   nothing.
3. `security definer` functions set `search_path = ''`, check the caller
   themselves and revoke `execute` from `public` and `anon`.
4. Tenant tables carry `org_id`, and their policies use the helpers in the
   `app` schema (`app.is_org_member`, `app.has_org_role`).
5. Ids default to `app.new_id('<prefix>')` and have a format check, e.g.
   `check (id ~ '^org_[0-9A-HJKMNP-TV-Z]{26}$')`. Add the prefix to
   `src/server/ids.ts`.
6. Writes that touch more than one row or table are a function in `public`,
   called through the service layer in `src/server/services` with `rpc()`, so
   they run in one transaction.
7. Add a pgTAP test proving one organization can't read or change another's
   rows.

Migrations run as `postgres`, which is not a superuser. Functions our
migrations create get no `execute` for `anon` or `authenticated`, in `public`
or `app`, unless a migration grants it. `service_role` can execute new
functions in `public` but not in `app`.

Extension functions can keep `execute` for `public`. When `pgmq` and `pg_cron`
are installed on the local stack (no migration installs them yet), `anon` and
`authenticated` hold `execute` on both `pgmq.drop_queue` overloads and on five
of the seven `cron` functions. They can't call them only because they have no
`usage` on the `pgmq` and `cron` schemas.

- Before a migration grants `usage` on an extension schema whose functions
  `postgres` owns (such as `pgmq`), it must revoke `execute` from `public`,
  `anon` and `authenticated` on that schema's functions, then grant back only
  what is needed.
- After any such revoke, and after any `alter extension ... update`, check
  with `has_function_privilege` that `anon` and `authenticated` really lost
  it. `revoke` reports success even when it removes nothing.
- `postgres` doesn't own every extension schema. It can't remove the `public`
  `execute` grant on the `cron` functions, which `supabase_admin` owns and
  granted, so `anon` and `authenticated` must never get `usage` on `cron`.
- `tests/rls_coverage.test.sql` fails if `anon` or `authenticated` has `usage`
  on `cron` or `pgmq`. A migration that grants `usage` on `pgmq` must change
  that test.

## Application code

Only `src/server/` may import `@supabase/*` (oxlint enforces this).

- `src/server/db/client.ts`: `createServerSupabase()` gives a client acting as
  the signed-in user, using the publishable key, so RLS always applies.
- `src/server/services/`: the service layer. Each function takes that client
  as its first argument.

## Hosted projects

- **Local:** Docker, through the CLI. There is no cloud project.
- **Staging:** `nxgp-exchange-staging`. Vercel Preview points here.
- **Production:** created before launch. Vercel Production stays unset until
  then.

Migrations are applied by hand for now, staging first. In CLI 3, `db push`
and `issues` target the local stack unless given `--remote`:

```sh
pnpm --filter exchange exec supabase link --project-ref <project-ref>
pnpm --filter exchange exec supabase db push --remote --dry-run   # review what will run
pnpm --filter exchange exec supabase db push --remote
pnpm --filter exchange exec supabase issues --type security --remote
```

Projects on the Free plan pause after about a week with no activity. To resume
one, open it in the Supabase dashboard and choose **Restore project**. The data
is kept.
