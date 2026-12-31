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
on every table, anon has no grants, every `security definer` function pins its
`search_path`, every table has the audit trigger, `authenticated` cannot write
any table directly, and every volatile function it can call emits an event.
The rest is for review and the per-table tests.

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
6. Every write is a function in `public` that calls `app.emit_event`, called
   through the service layer in `src/server/services` with `rpc()`. The row
   change, its audit entry and its event then commit or roll back together.
   `authenticated` gets no insert, update or delete grants on tables.
7. Every new table gets the audit trigger (see "Audit log and domain events").
8. Add a pgTAP test proving one organization can't read or change another's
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

## Audit log and domain events

Two tables record what happens. Both are written in the same transaction as the
change, so a rolled-back change leaves nothing behind.

- `audit_log` says who changed what. A row trigger writes one entry for every
  insert, update and delete on an audited table, with the before and after rows.
- `domain_events` is the outbox. A service function calls
  `app.emit_event(type, subject_type, subject_id, payload, org_id)` and a relay
  (a later PR) publishes the event. Event types look like `organization.renamed`.

Entries and events share a `tx_id` (the transaction id) when they come from one
write.

### Who is the actor

Every entry and event records an `actor_type` and `actor_id`, picked in this
order:

1. A signed-in user whose Auth account is linked: `user` and their `usr_` id.
   This always wins, so a user can't pose as a job by setting `app.job` or the
   header.
2. A signed-in Auth account with no linked user: `system` and `unlinked-session`.
   The `anon` role: `system` and `anonymous`. Nothing writes in these cases
   today. The `auth_uid` column still records who it was.
3. Any other role (`service_role`, `postgres` and so on) is a named job. The
   name is the `app.job` setting (`select set_config('app.job', 'outbox-relay', true)`),
   else the `x-nxgp-job` request header (set it in `global.headers` of a
   supabase-js client that uses the secret key), else the role's own name.
   Job names match `^[a-z][a-z0-9_.:-]{0,63}$`; anything else fails with 22023.

### Append-only

Nobody can update, delete or truncate `audit_log`, not `authenticated`, not
`service_role`, and not `postgres` (a trigger refuses it with 42501, even for
`delete ... where false`). Nobody inserts into it directly either; entries come
from the row triggers and `write_audit_entry`. Members of an organization can
read that organization's entries. Entries with no `org_id`, such as every
`users` entry, are only readable server-side.

An event never changes after it is written, not even for `postgres`. Only the
relay columns move.

The owner could still disable the trigger in a migration. Review is the control
for that, and `tests/rls_coverage.test.sql` fails if the trigger is missing or
disabled.

### write_audit_entry

`public.write_audit_entry(p_action, p_subject_type, p_subject_id, p_metadata,
p_org_id, p_actor_type, p_actor_id)` writes an audit entry that is not a row
change, such as an AI suggestion, and returns its `aud_` id. It is the one
function in `public` that writes without emitting an event. An audit entry is
not a business event.

- A signed-in user can only write as themselves, and only for an organization
  they belong to. A system actor or another user's id gets 42501.
- `service_role` can name a system actor, or an existing user. It can't run
  `create_organization`, `rename_organization`, `update_my_name` or
  `complete_sign_up`; those are for signed-in users only.
- `anon` can't call it.
- Row-change entries come only from the row trigger, so nobody can forge one
  here, `service_role` included. An action ending in `.insert`, `.update` or
  `.delete`, an action whose first word is the name of a table in `public`, or
  a subject type that is a table name gets 22023.
- App entries use singular subject types (for example `organization`,
  `application`), because table names are reserved for the row trigger's
  entries. Adding a public table whose name matches an existing app action's
  first word or subject type would make those writes fail, so pick table names
  accordingly.
- The action is dotted lowercase words (`ai.resume_parse.prefill_suggested`),
  at most 100 characters. Subject type and subject id come together or not at
  all. Metadata is a JSON object up to 64 KiB.

### Relay columns

For the relay in PR 3, `domain_events` has `status` (`pending`, `processing`,
`published`, `dead`), `attempts`, `available_at` (not before), `last_attempt_at`,
`published_at` and `last_error`. `service_role` can read events and update only
those columns. A partial index covers pending events by `available_at`.

### Adding a table

1. Add the audit trigger in the migration that creates the table. The argument
   is the column that holds the organization id. Leave it out if the table has
   none, and its entries will have no `org_id`:

   ```sql
   create trigger <table>_audit after insert or update or delete on public.<table>
     for each row execute function app.audit_row_change('org_id');
   ```

2. Write changes through a function in `public` that ends with
   `perform app.emit_event(...)` after the change. Skip a no-op (no write, no
   event).
3. Grant `authenticated` select only.

A table that is itself an append-only log can be excluded from the trigger
check, but that change belongs in `tests/rls_coverage.test.sql` and needs review.

## Account types

`user_account_types` says which front door a user has: `developer`, `client`,
`publisher` or `staff`, many per user. It grants no data access: every tenant
policy uses memberships only, so a type row alone reads no organization data.
Users can read their own rows. No signed-in user can write them; only the
functions below do.

- `public.complete_sign_up(type, name)` links the signed-in Auth account to a
  `users` row (creating one, or linking an unlinked row with the same email)
  and records a self-serve type. Only `developer` and `client` are self-serve;
  `publisher` and `staff` come only through invitations. A person holds at most
  one of developer or client (the rule lives in the function, not in a
  constraint). Publisher can be added to either; staff is exclusive. Asking
  again for the type already held writes nothing and emits nothing; a change
  emits `user.signed_up`.
- Sign-in methods: developer = email link or GitHub; client = email link,
  Google or Microsoft (provider id `azure`); publisher and staff = email link
  only. `complete_sign_up` checks every identity on the Auth account against the
  requested type (developer or client) and refuses an account with no
  identities. `app.is_staff()` refuses any OAuth identity for staff. Nothing
  enforces the publisher rule yet; that comes with invitations, a later slice.
- Names are stripped of leading and trailing whitespace, capped at 200
  characters, stripped again and stored as null if empty. A name is never
  rejected. The function is the one place this rule lives.
- `app.current_aal()`, `app.has_account_type(type)` and `app.is_staff()` are the
  helpers. Staff means the staff type, membership of an `nxgp` organization,
  MFA verified (`aal2`) and no OAuth identity on the Auth account, all four
  every time.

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
