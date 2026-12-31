-- Schema-wide guards. These cover future tables and functions too: a new
-- table without RLS, anything granted to anon, a table without the audit
-- trigger, or a write that skips the event fails CI.
begin;
create extension if not exists pgtap with schema extensions;
select plan(22);

select is_empty(
  $$ select c.relname from pg_class c
     where c.relnamespace = 'public'::regnamespace
       and c.relkind in ('r', 'p')
       and not c.relrowsecurity $$,
  'every table in public has row-level security enabled'
);

select is_empty(
  $$ select c.relname from pg_class c
     where c.relnamespace = 'public'::regnamespace
       and c.relkind in ('r', 'p', 'v', 'm', 'f')
       and (has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
            or has_any_column_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')) $$,
  'anon has no privileges on any table or view in public'
);

select is_empty(
  $$ select p.oid::regprocedure::text from pg_proc p
     where p.pronamespace in ('public'::regnamespace, 'app'::regnamespace)
       and has_function_privilege('anon', p.oid, 'EXECUTE') $$,
  'anon cannot execute any function in public or app'
);

select is_empty(
  $$ select p.oid::regprocedure::text from pg_proc p
     where p.pronamespace in ('public'::regnamespace, 'app'::regnamespace)
       and p.prosecdef
       and not exists (
         select 1 from unnest(coalesce(p.proconfig, '{}')) cfg where cfg = 'search_path=""'
       ) $$,
  'every security definer function pins an empty search_path'
);

select ok(
  not has_schema_privilege('anon', 'app', 'USAGE'),
  'anon has no usage on the app schema'
);

-- The extension schemas below can leave `execute` on their functions granted to
-- public (see supabase/README.md), so anon and authenticated must never get
-- usage on them. A schema that isn't installed is skipped, not failed.
select case
  when to_regnamespace('cron') is null then skip('cron schema not installed', 1)
  else ok(
    not has_schema_privilege('anon', 'cron', 'USAGE')
    and not has_schema_privilege('authenticated', 'cron', 'USAGE'),
    'anon and authenticated have no usage on the cron schema'
  )
end;

select case
  when to_regnamespace('pgmq') is null then skip('pgmq schema not installed', 1)
  else ok(
    not has_schema_privilege('anon', 'pgmq', 'USAGE')
    and not has_schema_privilege('authenticated', 'pgmq', 'USAGE'),
    'anon and authenticated have no usage on the pgmq schema'
  )
end;

-- Background jobs (pgmq, the jobs schema, pg_net). Nothing in pgmq or jobs is for
-- the API roles: the worker reaches the queues only through the job_* functions.
select ok(
  not has_schema_privilege('anon', 'jobs', 'USAGE')
  and not has_schema_privilege('authenticated', 'jobs', 'USAGE'),
  'anon and authenticated have no usage on the jobs schema'
);
select ok(
  not has_schema_privilege('service_role', 'jobs', 'USAGE')
  and not has_schema_privilege('service_role', 'pgmq', 'USAGE'),
  'service_role has no usage on the jobs or pgmq schemas'
);
select is_empty(
  $$ select c.oid::regclass::text from pg_class c
     where c.relnamespace in ('jobs'::regnamespace, 'pgmq'::regnamespace)
       and c.relkind in ('r', 'p', 'v', 'm', 'f')
       and exists (
         select 1 from unnest(array['anon', 'authenticated', 'service_role']) r
         where has_table_privilege(r, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
            or has_any_column_privilege(r, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
       ) $$,
  'anon, authenticated and service_role have no privileges on any table in jobs or pgmq, queue tables included'
);
select is_empty(
  $$ select p.oid::regprocedure::text from pg_proc p
     where p.pronamespace = 'pgmq'::regnamespace
       and (has_function_privilege('anon', p.oid, 'EXECUTE')
            or has_function_privilege('authenticated', p.oid, 'EXECUTE')
            or has_function_privilege('service_role', p.oid, 'EXECUTE')) $$,
  'anon, authenticated and service_role cannot execute any pgmq function'
);
-- The worker API: service_role runs it, signed-in users never do.
select is_empty(
  $$ select p.oid::regprocedure::text from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and has_function_privilege('service_role', p.oid, 'EXECUTE')
       and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
       and p.proname !~ '^job_' $$,
  'every function in public that service_role can run and authenticated cannot is named job_*'
);
-- pg_net's grants to anon and authenticated can't be revoked (supabase_admin owns
-- them), so nothing they can call may reach it, and nothing may carry a bypass
-- credential or the app's host.
select is_empty(
  $$ select p.oid::regprocedure::text from pg_proc p
     where p.pronamespace in ('public'::regnamespace, 'app'::regnamespace, 'jobs'::regnamespace)
       and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))
       and p.prosrc ~* '\mnet\.' $$,
  'no function that anon or authenticated can execute, in public, app or jobs, mentions net.'
);
select is_empty(
  $$ select p.oid::regprocedure::text from pg_proc p
     where p.pronamespace in ('public'::regnamespace, 'app'::regnamespace, 'jobs'::regnamespace)
       and (p.prosrc ~* 'bypass' or p.prosrc ~* 'vercel') $$,
  'no function in public, app or jobs mentions a bypass or Vercel'
);
-- A platform default we can't change, recorded so that a change shows up: Supabase
-- grants usage on net to anon and authenticated, and they can read the requests
-- pg_net has queued until it sends them. Hence the short-lived signature (see
-- the Background jobs section of supabase/README.md).
select ok(
  has_schema_privilege('anon', 'net', 'USAGE') and has_schema_privilege('authenticated', 'net', 'USAGE'),
  'platform default: anon and authenticated have usage on net (not revocable by postgres)'
);

-- Every write is audited. Trigger type bits: 1 row, 2 before, 4 insert, 8 delete,
-- 16 update, 64 instead of. 29 is an AFTER ROW trigger for insert, update and delete.
select is_empty(
  $$ select c.relname from pg_class c
     where c.relnamespace = 'public'::regnamespace
       and c.relkind in ('r', 'p')
       and c.relname not in ('audit_log', 'domain_events')
       and not exists (
         select 1 from pg_trigger t
         where t.tgrelid = c.oid
           and t.tgfoid = 'app.audit_row_change'::regproc
           and not t.tgisinternal
           and t.tgenabled in ('O', 'A')
           and (t.tgtype & 95) = 29
       ) $$,
  'every table in public except audit_log and domain_events has an enabled audit trigger for insert, update and delete'
);

-- Every write is a function. A signed-in user changes data only by calling one.
select is_empty(
  $$ select c.relname from pg_class c
     where c.relnamespace = 'public'::regnamespace
       and c.relkind in ('r', 'p', 'v', 'm', 'f')
       and (has_table_privilege('authenticated', c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE')
            or has_any_column_privilege('authenticated', c.oid, 'INSERT, UPDATE')) $$,
  'authenticated has no insert, update, delete or truncate on any table in public, column grants included'
);

-- A source match, not a proof: the behavioural proof is in service_writes.test.sql.
-- write_audit_entry, matched by its exact signature, is the one exception, because an
-- audit entry is not a business event. An overload of it is not exempt.
select is_empty(
  $$ select p.oid::regprocedure::text from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.prokind = 'f'
       and p.provolatile = 'v'
       and p.oid <> 'public.write_audit_entry(text,text,text,jsonb,text,text,text)'::regprocedure
       and has_function_privilege('authenticated', p.oid, 'EXECUTE')
       and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
       and p.prosrc !~ 'app\.emit_event[[:space:]]*\(' $$,
  'every volatile function in public that authenticated can run, except the write_audit_entry signature, calls app.emit_event'
);

-- service_role is the relay and the jobs. It never edits the audit log, and it
-- can only move the relay columns of an event.
select is_empty(
  $$ select 'audit_log' where has_table_privilege('service_role', 'public.audit_log', 'INSERT, UPDATE, DELETE, TRUNCATE')
       or has_any_column_privilege('service_role', 'public.audit_log', 'INSERT, UPDATE') $$,
  'service_role has no insert, update, delete or truncate on audit_log'
);
select is_empty(
  $$ select 'domain_events' where has_table_privilege('service_role', 'public.domain_events', 'INSERT, DELETE, TRUNCATE')
       or has_any_column_privilege('service_role', 'public.domain_events', 'INSERT') $$,
  'service_role cannot insert, delete or truncate domain_events'
);
select is(
  (select string_agg(attname::text, ',' order by attname::text) from pg_attribute
   where attrelid = 'public.domain_events'::regclass and attnum > 0 and not attisdropped
     and has_column_privilege('service_role', attrelid, attname, 'UPDATE')),
  'attempts,available_at,last_attempt_at,last_error,published_at,status',
  'service_role can update only the relay columns of domain_events'
);

-- Append-only needs the trigger on and firing before update, delete and truncate
-- for each statement (bits 2 + 8 + 16 + 32 = 58).
select ok(
  exists (
    select 1 from pg_trigger t
    where t.tgrelid = 'public.audit_log'::regclass
      and t.tgfoid = 'app.refuse_audit_change'::regproc
      and not t.tgisinternal
      and t.tgenabled = 'O'
      and t.tgtype = 58
  ),
  'audit_log has its append-only trigger, enabled, for update, delete and truncate'
);

select * from finish();
rollback;
