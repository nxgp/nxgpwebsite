-- Schema-wide guards. These cover future tables and functions too: a new
-- table without RLS, or anything granted to anon, fails CI.
begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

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

select * from finish();
rollback;
