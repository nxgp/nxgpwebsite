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

Extension functions can keep `execute` for `public`. With `pgmq` and `pg_cron`
installed on a fresh local stack, `anon` and `authenticated` hold `execute` on
both `pgmq.drop_queue` overloads and on five of the seven `cron` functions.
They can't call them only because they have no `usage` on the `pgmq` and `cron`
schemas. The jobs migration (`..._jobs_queue_and_worker_api.sql`) installs
`pgmq`, `pg_cron` and `pg_net`, and revokes `execute` on every `pgmq` function
from `public`, `anon`, `authenticated` and `service_role`. `cron` keeps its
rule: nobody but `postgres` gets `usage`. `pg_net` is the exception, see
"Background jobs" below.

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
  on `cron`, `pgmq` or `jobs`, or any privilege on a table in `pgmq` or `jobs`,
  or can execute a `pgmq` function. A migration that grants any of that must
  change that test.

## Audit log and domain events

Two tables record what happens. Both are written in the same transaction as the
change, so a rolled-back change leaves nothing behind.

- `audit_log` says who changed what. A row trigger writes one entry for every
  insert, update and delete on an audited table, with the before and after rows.
- `domain_events` is the outbox. A service function calls
  `app.emit_event(type, subject_type, subject_id, payload, org_id)` and the
  relay (see "Background jobs") publishes the event. Event types look like
  `organization.renamed`.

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

For the relay, `domain_events` has `status` (`pending`, `processing`,
`published`, `dead`), `attempts`, `available_at` (not before), `last_attempt_at`,
`published_at` and `last_error`. `service_role` can read events and update only
those columns. A partial index covers pending events by `available_at`. The
relay never uses `processing`, because it hands an event off in one transaction,
and never touches an event that is in it.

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

## Background jobs

Multi-step work (anything slow, or that has to survive a restart) runs as a
job. A job is a message on a `pgmq` queue. A worker, a Next.js route, claims it,
runs its steps and acknowledges it. The database half is two migrations:
`..._jobs_queue_and_worker_api.sql` and `..._outbox_relay_and_schedule.sql`.

### The flow

```
service write --same transaction--> domain_events (pending)
pg_cron, every 30 s: jobs.tick()
  1. jobs.relay_outbox(): per event, one message per subscription on `jobs`,
     and the event becomes published, in one transaction
  2. if a job is due and Vault has the kick settings: jobs.kick_worker()
        pg_net --> jobs-kick Edge Function --> worker route
worker: job_relay_outbox, then job_claim --> run steps (job_complete_step)
        --> job_succeed | job_fail
```

The relay lives in SQL so that the message and the event's new status commit
together: no event is handed off twice or lost. It also runs with no worker
URL, so a local database or an unconfigured staging still relays events and
queues jobs; it just never runs them. The worker calls the relay too, so a kick
processes fresh events straight away.

### Tables and queues

- `pgmq` queue `jobs`: the work. Messages look like
  `{"v":1,"job_id":"job_...","type":"<job type>","payload":{...},"event":{...} or null}`.
  `event` has `id`, `type`, `org_id`, `subject_type`, `subject_id` and
  `occurred_at` (the relay fills it; `job_enqueue` leaves it null).
- `pgmq` queue `jobs_dead`: the dead-letter queue. Messages look like
  `{"job":<original message>,"error":"...","attempts":n,"reason":"...","failed_at":"..."}`.
  `reason` is `failed`, `permanent`, `unknown_type`, `invalid` or `crashed`.
  Nothing reads it automatically.
- `pgmq` archive tables `a_jobs` and `a_jobs_dead`: finished and handled
  messages, kept 14 days.
- `jobs.steps`: one checkpoint per finished step, `(job_id, step, output)`.
- `jobs.subscriptions`: `(event_type, job_type)`. Which job types an event
  type starts.

The queue tables are logged, so messages survive a Postgres restart. None of
these are reachable from the Data API or by `anon`, `authenticated` or
`service_role`. The worker uses only these functions in `public`, which only
`service_role` can run (each also checks the caller and refuses anyone else with
42501, and clamps every number it is given):

| Function | Does |
|---|---|
| `job_enqueue(p_type, p_payload, p_delay_seconds)` | Puts a job on the queue with no event. Returns its `job_id`. Delay 0 to 3600 s |
| `job_claim(p_limit, p_visibility_seconds, p_max_attempts)` | Hands out due jobs: limit 1 to 50, hidden for 30 to 900 s, at most 1 to 10 attempts. Returns the message, the attempt number and the completed steps with their outputs. Jobs that used up their attempts are dead-lettered and also returned, marked `crashed`, outside the limit. Reads at most 100 messages a call |
| `job_complete_step(p_job_id, p_step, p_output)` | Records a checkpoint. The first one for a step wins |
| `job_succeed(p_msg_id)` | Archives the job |
| `job_fail(p_msg_id, p_error, p_retry_in_seconds, p_give_up, p_reason)` | Retry in 1 to 3600 s, or move to `jobs_dead` and archive. Returns `retrying`, `dead` or `missing` |
| `job_relay_outbox(p_limit)` | Runs the relay for up to 1 to 500 events |

### Retry and dead-letter rules

The retry policy (the numbers) lives in the worker, `src/server/jobs/retry.ts`.
The SQL clamps what the worker asks for and does the dead-letter move.

| Case | What happens |
|---|---|
| A step throws | Before attempt 5: retry after 30 s doubled each attempt (30, 60, 120, 240 s), capped at 15 min, plus up to 10% jitter. Attempt 5: `jobs_dead`, reason `failed` |
| The run's 8 s budget cuts a job off | Retry in 5 s, so the next tick picks it up. It counts as an attempt. On attempt 5: `jobs_dead`, reason `failed` |
| A permanent error, an unknown job type or a bad message | `jobs_dead` at once (`permanent`, `unknown_type`, `invalid`) |
| A step returns something other than an object, or a handler has two steps of one name | `jobs_dead` at once, reason `invalid`. With duplicate names, no step runs |
| The worker dies mid-job (crash, timeout, deploy) | No acknowledgement, so the message reappears after its visibility timeout (120 s) and counts as an attempt. After more than 5 reads, `job_claim` moves it to `jobs_dead` with reason `crashed` and returns it marked `crashed`, for the worker to log |
| A retried job | Steps with a checkpoint are skipped and get their stored outputs |
| Success | Archived. The archive and the checkpoints are kept 14 days, then purged daily |
| `jobs_dead` | Kept until someone acts on it (below) |
| An event the relay can't publish | Retried after 30 s doubled each attempt, capped at 1 hour. The 10th failure makes it `dead` (below) |

The error text in the dead-letter message is cut to 2000 characters by the
database. The worker sends only `Name: message`, cut to 500 characters, with no
stack and no payload; steps must not put a secret in an error message.

How a run behaves (`src/server/jobs/worker.ts`):

- It first calls `job_relay_outbox(100)`, then claims one job at a time (hidden
  for 120 s) until a claim returns no rows, 25 jobs are done or less than 3 s of
  the route's 8 s budget is left (`WORKER_BUDGET_MS` in `src/server/jobs/http.ts`;
  the worker's own default, for other callers, is longer; the 3 s is the
  `claimReserveMs` option). Claiming one at a time means nothing is claimed
  and left waiting behind a slow job, and the reserve means a job is rarely
  started near the end of the budget. A claim can also return crashed jobs,
  already dead-lettered. The worker logs them and counts them as dead, without
  running or acknowledging them, and they don't count towards the 25. The
  signal a step gets (`ctx.signal`) aborts when the 8 s are up. A job the budget cuts
  off (a step still left to start, or the abort itself thrown) fails that
  attempt and is released to retry in 5 s, not after the backoff, because it
  did nothing wrong. Any other error, however late, gets the normal backoff.
  So a step passes `ctx.signal` to each query (`.abortSignal(ctx.signal)`) and,
  because supabase-js returns an abort as an ordinary error object, calls
  `ctx.signal.throwIfAborted()` before throwing its own error after a failed
  one. A job cut off still counts as an attempt (`read_ct` is the attempt
  count), so a job that can never finish inside the budget reaches the last
  attempt and is dead-lettered like any other. A step that ignores the signal
  can run on until the route's `maxDuration` of 60 s, which only covers a step
  that overruns.
- Throughput: each 30 s tick gives the worker up to about 8 s, and a run does
  at most 25 jobs. That is ample for the short jobs here; a long job type
  needs steps that each finish well inside 8 s, or a bigger budget chosen
  together with the whole timeout chain below.
- Each step that has no checkpoint runs, then `job_complete_step` stores its
  output. After the last step, `job_succeed` archives the message.
- A `PermanentJobError` (`src/server/jobs/types.ts`), an unknown job type, a
  malformed message, a handler with a step name outside `^[a-z][a-z0-9_]{0,62}$`
  or with two steps of one name, a step that returns something other than an
  object, or a checkpoint the database refuses for good (an error code starting 22 or
  23, such as an output over 64 KiB; reason `invalid`) goes straight to
  `jobs_dead`. Any other error retries
  until attempt 5.
- If an acknowledgement (checkpoint, success or failure) can't be sent, the
  worker logs it and moves on. The message reappears after its visibility
  timeout, the same path as a crash.
- It logs one JSON line per job (type, job id, attempt, outcome, milliseconds)
  and returns only counts. The line for a crashed job has the outcome `crashed`
  and no milliseconds, and a type, id or attempt that isn't well-formed is
  logged as null. Never payloads or environment values.

### Step idempotency

Delivery is at least once. A step can run twice if the worker dies after its
side effect and before `job_complete_step`. So every step with a side effect
must be safe to repeat: use a natural key, an upsert, or check first. Write the
checkpoint right after the effect, and put what later steps need in its output.

### Adding a job type

1. Name the job type, lowercase with dots (`notification.send_welcome`). It
   matches `^[a-z][a-z0-9_.:-]{0,63}$`.
2. To start it from a domain event, add a subscription in a migration:

   ```sql
   insert into jobs.subscriptions (event_type, job_type)
   values ('organization.created', 'notification.send_welcome');
   ```

   One event can start several job types, and the job gets the event's payload
   and an `event` object. For a job no event starts, call `job_enqueue`.
3. Add the handler, its steps and its tests in `src/server/jobs/`, and register
   it in `src/server/jobs/registry.ts`. A job type with no handler goes to
   `jobs_dead` as `unknown_type`. A handler is `{ type, steps }`; each step is
   `{ name, run(ctx) }`, with a name no other step of the handler has, and must
   return an object, the JSON to checkpoint. `ctx` has the
   job's database client (`ctx.db`), the event and payload, the outputs of
   earlier steps (`ctx.outputs`) and `ctx.signal`. Throw `PermanentJobError`
   when a retry can't help. Anything `ctx.db` writes is audited as
   `('system', <job type>)`.

`sample.organization_digest` (`src/server/jobs/sample-organization-digest.ts`)
is the sample: a read-only, three-step digest of a new organization
(`load_organization`, `count_members`, `record_digest`), started by
`organization.created`. It sends nothing and writes no rows.

### The worker route, the kicker and the signature

- `POST /exchange/api/jobs/worker` is `src/app/api/jobs/worker/route.ts`, a
  wrapper over `handleWorkerRequest` in `src/server/jobs/http.ts`. In order:
  flag off, 404; `JOBS_WORKER_SECRET` unset, 404 (so where jobs aren't
  configured the route looks like it doesn't exist); signature missing, wrong
  or stale, 401 with an empty body; `SUPABASE_URL` or `SUPABASE_SECRET_KEY`
  missing or unusable, 503 with an empty body (the log names the variables);
  otherwise it runs the worker and answers 200 with
  `{ relayed, succeeded, retried, dead }` and nothing else.
- Timeouts nest: the worker's run budget (8 s, `src/server/jobs/http.ts`) <
  the kicker's wait for the route (10 s, `TIMEOUT_MS` in
  `supabase/functions/jobs-kick/handler.ts`) < pg_net's wait for the kicker
  (15 s, `timeout_milliseconds` in `jobs.kick_worker()`). Change one and check
  the other two. The 8 s is measured inside `runWorker`, after the cold start,
  the signature check and the client setup, and the 3 s reserve means no new
  job is started in the last 3 s. A step that is already running (plus its
  acknowledgements) can still overrun, so the kicker can occasionally answer
  504 although the worker finishes normally, up to `maxDuration` 60 s. That
  504 is benign when later ticks show the queue draining.
- `supabase/functions/jobs-kick/` is the Edge Function the database calls (see
  "The pg_net constraint"). It checks the database's signature, then makes one
  POST to `JOBS_WORKER_URL` with the host's bypass header and a fresh worker
  signature, and returns only `{"worker_status": <number>}`. It forwards
  nothing from the incoming request, doesn't follow redirects, gives up after
  10 s (504; a network error is 502), and refuses (503) a `JOBS_WORKER_URL`
  that isn't https, whose path isn't exactly `/exchange/api/jobs/worker`, or
  that has a query, fragment or user. Its logic is
  in `handler.ts`, with no Deno globals, so vitest covers it; `index.ts` is the
  `Deno.serve` line. JWT verification is off for it (`config.jsonc`), because
  the database can't hold a JWT safely; the HMAC is its authentication.
- A signature is two headers: `x-nxgp-jobs-timestamp` (unix seconds, a decimal
  string) and `x-nxgp-jobs-signature` (lowercase hex HMAC-SHA256, under the
  key, of `v1:<purpose>:<timestamp>`). The purpose is `jobs-kick` (database to
  kicker, key `JOBS_KICK_SECRET`) or `jobs-worker` (kicker to worker, key
  `JOBS_WORKER_SECRET`), so one can't be replayed as the other. Accepted within
  120 s of the receiver's clock, either side.
  `src/server/jobs/signature.ts` signs and verifies with Web Crypto only; the
  kicker keeps a byte-identical copy (it can't import from `src/` when
  deployed), and a unit test fails if the two differ. The test vectors in that
  test are the ones `tests/jobs_schedule.test.sql` uses.
- Run the kicker locally with `supabase/functions/.env` (gitignored, copied
  from `functions/.env.example`):
  `pnpm --filter exchange exec supabase functions serve jobs-kick --env-file supabase/functions/.env`.
  An unsigned POST to `http://127.0.0.1:54321/functions/v1/jobs-kick` gets 401
  from the function itself (an empty body), which shows the HMAC check is what
  guards it.

### The secret key

`SUPABASE_SECRET_KEY` bypasses RLS, so only the jobs module reads it:
`src/server/db/admin.ts` (`createJobsSupabase(jobName)`) and `src/server/jobs/`.
`.oxlintrc.json` enforces it: nothing outside `src/server/jobs/` may import
`src/server/db/admin`, and nothing outside `src/server/jobs/` and
`src/app/api/jobs/` may import the jobs module. The files under
`src/app/api/jobs/` can't be imported either, so a re-export there doesn't
open a way round. So pages, server actions,
services and Scout can't reach it; they start a job by writing a domain event.
`createJobsSupabase` sends the job name as `x-nxgp-job`, refuses a publishable
key in `SUPABASE_SECRET_KEY`, and never puts a value in an error. Set it in
Vercel for Preview only; leave Production unset.

Lint only sees `import ... from`. A dynamic `import()` or a `require()` gets
past it, so `src/server/jobs/boundary.test.ts` (part of `pnpm test`, no Docker)
reads every `.ts`, `.tsx`, `.mjs` and `.js` file under `src/` and `scripts/` and
fails if one outside `src/server/jobs/` (plus `admin.ts` and its test) loads the
admin client that way, or if one outside `src/server/jobs/` and
`src/app/api/jobs/` loads the jobs module that way. A dynamic call whose
argument isn't a plain string counts as a failure there too, because it can't
be checked. The same test fails if a source under `src/` outside
`src/server/jobs/`, `admin.ts` and its test so much as names
`SUPABASE_SECRET_KEY`, so no other file can build its own client with it.

### Inspecting jobs

Run these as `postgres` (the SQL editor, or `psql` against the local stack):

```sql
select * from pgmq.metrics('jobs');                       -- queue length, oldest message age
select msg_id, read_ct, vt, message from pgmq.q_jobs order by msg_id;          -- waiting or running
select msg_id, archived_at, message from pgmq.a_jobs order by archived_at desc limit 20;
select * from jobs.steps where job_id = 'job_...';        -- checkpoints of one job
select msg_id, message ->> 'reason' as reason, message ->> 'error' as error,
       message -> 'job' ->> 'type' as type, message ->> 'failed_at' as failed_at
  from pgmq.q_jobs_dead order by msg_id;
select jobname, schedule, active from cron.job;
select status, return_message, start_time from cron.job_run_details order by start_time desc limit 10;
select id, type, attempts, last_error from public.domain_events where status = 'dead';
```

A job in `q_jobs` with `vt` in the future is claimed or waiting to retry.

### Requeue a dead job, retry a dead event

After fixing the cause, as `postgres`:

```sql
select jobs.requeue_dead(<msg_id from pgmq.q_jobs_dead>);   -- returns the job_id
select jobs.retry_event('evt_...');                          -- a dead event back to pending
```

`requeue_dead` puts the job back on `jobs` with a fresh read count (attempt 1)
and keeps its checkpoints, so finished steps are not run again. `retry_event`
makes the event pending and due now, and resets its attempts to 0, so it gets a
fresh budget of 10 attempts. Its `last_error` stays until the next attempt.

### The pg_net constraint

`pg_net` sends the kick. Supabase gives `anon` and `authenticated` `usage` on
the `net` schema, `execute` on `net.http_post` and `select` on
`net.http_request_queue`. `postgres` can't revoke any of it, because
`supabase_admin` owns those objects. So any role that can log in can read the
requests `pg_net` has queued but not yet sent, headers included. What we do
about it:

- `net` is never an exposed API schema (`config.jsonc`, `api.schemas`), and no
  function that `anon` or `authenticated` can run mentions `net.`.
- The request holds a URL, a timestamp and an HMAC signature that is only
  accepted for two minutes. It never holds the signing key. A leaked signature
  can at most trigger one more worker run.
- The kick goes to the `jobs-kick` Edge Function. Anything the app's host needs
  for automation lives in that function's secrets, never in the database. No
  function in `public`, `app` or `jobs` mentions it.
- The kick URL and signing key are in Vault (`jobs_kick_url`, `jobs_kick_secret`).
  Supabase also lets `service_role` read decrypted Vault secrets over SQL, which
  we can't change. `service_role` is the secret key, which is more powerful than
  this key already.

`tests/rls_coverage.test.sql` checks these, and records the `net` grants so a
change in the platform default shows up. The `net.` check only sees a direct
reference in a function's own source: a function that `anon` or
`authenticated` can run and that calls `jobs.kick_worker()` would not be
caught, so a review has to look for that.

Never turn on the dashboard's **Expose Queues via PostgREST** setting. It
creates a `pgmq_public` schema and grants it to the API roles, which would let
signed-in users and `anon` send, read and delete messages on the queues,
including `jobs`. The queues are reached only through the `job_*` functions
that `service_role` runs.

### The cron jobs

Both run as `postgres` and hold no secrets, only function calls. A new
environment gets them from the migrations alone.

- `nxgp-jobs-tick`, every 30 seconds: `select jobs.tick()`. It relays due
  events, then kicks the worker if a job is due. With no due job it makes no
  HTTP call. A kick that fails (an unusable URL in Vault, say) doesn't undo the
  relay: the tick catches it, so cron still reports the run as succeeded, and
  the Postgres log gets the warning `jobs.tick: kick failed (<sqlstate>)`.
- `nxgp-jobs-maintenance`, daily at 03:17: `select jobs.purge()`. It deletes
  archived jobs and dead letters older than 14 days, the checkpoints of jobs
  that are gone, and `cron.job_run_details` older than 7 days.

Locally the tick runs too. With no Vault entries it relays and queues but sends
nothing, so jobs wait for a worker you start yourself. On staging, the tick only
reaches the worker once Vault has `jobs_kick_url` and `jobs_kick_secret` and
the `jobs-kick` function is deployed with its secrets. Without them, events are
still relayed and jobs still queue.

### Staging setup for jobs

A person does these (nothing here is committed or scripted), in this order:

1. Push the migrations (see "Hosted projects").
2. Deploy the function: `supabase functions deploy jobs-kick` (the `verify_jwt`
   setting comes from `config.jsonc`).
3. Set its secrets with `supabase secrets set`: `JOBS_KICK_SECRET` and
   `JOBS_WORKER_SECRET` (each 32 or more random bytes, different from each
   other), `JOBS_WORKER_URL` (the Preview to test, over https, with the path
   exactly `/exchange/api/jobs/worker` and nothing after it) and `VERCEL_PROTECTION_BYPASS` (the project's
   Protection Bypass for Automation secret from Vercel). Pointing the cron at
   another Preview means changing `JOBS_WORKER_URL` only.
4. Store the database's two settings in Vault through the dashboard's Vault
   page, not the SQL editor (its history keeps query text): `jobs_kick_url`
   (the function's URL) and `jobs_kick_secret` (the same value as the
   function's `JOBS_KICK_SECRET`).
5. In Vercel, Exchange project, **Preview** only: `SUPABASE_URL`,
   `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` and `JOBS_WORKER_SECRET`
   (the same value as the function's), and `EXCHANGE_ENABLED=true` for the
   branch under test. Production gets none of them. Redeploy that Preview:
   env vars and the bypass secret only apply to new deployments.

Until steps 2 to 4 are done the tick still relays events and queues jobs; it
just doesn't kick the worker.

### Staging smoke test

After the staging setup is done, run this as `postgres` in the SQL editor. The
sample job's first step fails permanently when the organization doesn't exist,
so the job ends in `jobs_dead` with reason `permanent`. That proves the whole
path: cron, `jobs-kick`, the worker, the dead-letter move.

```sql
select public.job_enqueue('sample.organization_digest', '{"organization_id":"org_00000000000000000000000000"}');
```

Wait about a minute (the tick runs every 30 seconds), then:

```sql
select id, status_code, content, error_msg, created from net._http_response order by created desc limit 5;  -- the kick
select msg_id, read_ct, vt, message from pgmq.q_jobs;                                              -- empty
select msg_id, archived_at, message from pgmq.a_jobs order by archived_at desc limit 5;            -- the original, archived
select msg_id, message ->> 'reason' as reason, message ->> 'error' as error from pgmq.q_jobs_dead; -- reason: permanent
```

The kicker answers 200 whenever it reached the worker, and puts the worker's
own status in the body, so read both. The kick worked when `status_code` is 200
and `content` is `{"worker_status":200}`. Otherwise:

| What you see | Meaning |
|---|---|
| 200, `worker_status` 401 | Either the worker rejected the signature (`JOBS_WORKER_SECRET` differs between the function's secrets and the Vercel Preview, or the clocks of the Edge Function and Vercel are more than 120 s apart), or Vercel's Deployment Protection refused the request (the Protection Bypass for Automation secret is wrong, or the Preview wasn't redeployed after it was set). The kicker returns only the status, so check the Preview's function logs: if the request reached the function it's the signature or the clocks, if not it's protection |
| 200, `worker_status` 403 | Vercel refused the request before the worker: check the bypass secret, that the Preview was redeployed after it was set, and the project's firewall |
| 200, `worker_status` 3xx | Redirects aren't followed. Usually Deployment Protection's login redirect (the bypass secret, as above) or a wrong `JOBS_WORKER_URL` |
| 200, `worker_status` 404 | The flag is off on that Preview (`EXCHANGE_ENABLED`), or `JOBS_WORKER_SECRET` is unset there. `JOBS_WORKER_URL` may also point at a deleted or wrong deployment, where Vercel itself answers 404 |
| 200, `worker_status` 503 | `SUPABASE_URL` or `SUPABASE_SECRET_KEY` is unset or unusable on that Preview (the Vercel function log names the variables) |
| 200, `worker_status` 500 | The run failed: check the Vercel function logs. A `job_claim failed` line there carries the database's error code |
| 401 | The kicker rejected the database's signature: Vault's `jobs_kick_secret` differs from the function's `JOBS_KICK_SECRET` (or the clocks are more than 2 minutes apart) |
| 503 | The kicker's own secrets are missing or invalid (`JOBS_KICK_SECRET`, `JOBS_WORKER_SECRET`, `JOBS_WORKER_URL`, `VERCEL_PROTECTION_BYPASS`) |
| 502 | A network error reaching the worker URL: check `JOBS_WORKER_URL` and that the Preview is up |
| 504 | The worker didn't answer within the kicker's 10 s. Benign when later ticks show the queue draining: a step that was already running can overrun the 8 s budget while the worker still finishes normally |
| 404 | Supabase's gateway has no such function: `jobs-kick` isn't deployed, or `jobs_kick_url` in Vault names the wrong one |
| no status, `error_msg` set | pg_net got no answer at all (a bad host name, a connection failure or its 15 s timeout): check `jobs_kick_url` in Vault |

If `net._http_response` has no new row, the tick isn't kicking: check the two
Vault entries, that `cron.job_run_details` shows the tick running, and the
Postgres log for `jobs.tick: kick failed` (cron reports success even then). When
you are done, delete the test dead letter:
`select pgmq.delete('jobs_dead', <msg_id>);`.


## Application code

Only `src/server/` may import `@supabase/*` (oxlint enforces this).

- `src/server/db/client.ts`: `createServerSupabase()` gives a client acting as
  the signed-in user, using the publishable key, so RLS always applies.
- `src/server/services/`: the service layer. Each function takes that client
  as its first argument.
- `src/server/db/admin.ts` and `src/server/jobs/`: background jobs, with the
  secret key. Reached only from the worker route (see "The secret key").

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
