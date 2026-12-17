-- public.write_audit_entry(): the one write that adds an audit entry and no
-- domain event. A user can only write as themselves, for their own organizations;
-- service_role (jobs) can name a system actor or an existing user.
begin;
create extension if not exists pgtap with schema extensions;
select plan(49);
\ir _fixtures.psql

-- Ana: owner of Org A
set local role authenticated;
set local request.jwt.claims to :'ana';

create temp table w_ana as
  select public.write_audit_entry(
    'ai.resume_parse.prefill_suggested', 'ai_call', 'aic_0001',
    '{"model":"test-model","fields":3}', 'org_0000000000000000000000000A'
  ) as id;
grant select on w_ana to authenticated;
select matches((select id from w_ana), '^aud_[0-9A-HJKMNP-TV-Z]{26}$', 'Ana gets back the aud_ id of her entry');

select results_eq(
  $$ select source, actor_type, actor_id, auth_uid::text, db_role, org_id, action, subject_type, subject_id,
            metadata, before is null, after is null, tx_id = pg_current_xact_id()::text::bigint
     from public.audit_log where id = (select id from w_ana) $$,
  $$ values ('app'::text, 'user'::text, 'usr_0000000000000000000000000A'::text,
             '00000000-0000-4000-8000-00000000000a'::text, 'authenticated'::text,
             'org_0000000000000000000000000A'::text, 'ai.resume_parse.prefill_suggested'::text,
             'ai_call'::text, 'aic_0001'::text, '{"fields": 3, "model": "test-model"}'::jsonb,
             true, true, true) $$,
  'the entry is an app entry attributed to Ana, with her subject, metadata and organization'
);

create temp table w_ana_plain as select public.write_audit_entry('profile.viewed') as id;
select is_empty(
  $$ select id from public.audit_log where id = (select id from w_ana_plain) $$,
  'an entry with no organization is not readable through the API, even by its writer'
);

select lives_ok(
  $$ select public.write_audit_entry('profile.checked', null, null, '{}', null, 'user', 'usr_0000000000000000000000000A') $$,
  'Ana can name herself as the actor'
);

select throws_ok(
  $$ select public.write_audit_entry('profile.viewed', null, null, '{}', null, 'user', 'usr_0000000000000000000000000B') $$,
  '42501', null, 'Ana cannot write as Ben'
);
select throws_ok(
  $$ select public.write_audit_entry('profile.viewed', null, null, '{}', null, 'system', 'nightly-job') $$,
  '42501', null, 'Ana cannot write as a system actor'
);
select throws_ok(
  $$ select public.write_audit_entry('profile.viewed', null, null, '{}', 'org_0000000000000000000000000B') $$,
  '42501', null, 'Ana cannot write an entry into Org B'
);
select throws_ok(
  $$ select public.write_audit_entry('profile.viewed', null, null, '{}', 'org_00000000000000000000000000') $$,
  '42501', null, 'Ana cannot write an entry into an organization that does not exist'
);
select throws_ok(
  $$ select public.write_audit_entry('profile.viewed', null, null, '{}', null, 'user', null) $$,
  '22023', null, 'an actor type without an actor id is refused'
);
select throws_ok(
  $$ select public.write_audit_entry('profile.viewed', null, null, '{}', null, null, 'usr_0000000000000000000000000A') $$,
  '22023', null, 'an actor id without an actor type is refused'
);
select throws_ok(
  $$ select public.write_audit_entry('Profile Viewed') $$,
  '23514', null, 'an action with capitals and spaces is refused'
);
select throws_ok(
  $$ select public.write_audit_entry('viewed') $$,
  '23514', null, 'an action with no dot is refused'
);
select throws_ok(
  format('select public.write_audit_entry(%L)', 'a.' || repeat('b', 99)),
  '23514', null, 'an action over 100 characters is refused'
);
select throws_ok(
  $$ select public.write_audit_entry('profile.viewed', 'thing') $$,
  '23514', null, 'a subject type without a subject id is refused'
);
select throws_ok(
  $$ select public.write_audit_entry('profile.viewed', null, null, '[]') $$,
  '22023', null, 'metadata that is a JSON array is refused'
);
select throws_ok(
  $$ select public.write_audit_entry('profile.viewed', null, null, '"text"') $$,
  '22023', null, 'metadata that is a JSON string is refused'
);
select throws_ok(
  $$ select public.write_audit_entry('profile.viewed', null, null, null) $$,
  '22023', null, 'null metadata is refused'
);
select throws_ok(
  format('select public.write_audit_entry(%L, null, null, %L::jsonb)', 'profile.viewed',
         jsonb_build_object('blob', repeat('x', 65536))::text),
  '22023', null, 'metadata over 64 KiB is refused'
);
select lives_ok(
  format('select public.write_audit_entry(%L, null, null, %L::jsonb)', 'profile.viewed',
         jsonb_build_object('blob', repeat('x', 60000))::text),
  'metadata just under the limit is accepted'
);

-- Row-change entries come only from the row trigger. Nobody can forge one.
select throws_ok(
  $$ select public.write_audit_entry('memberships.delete', 'memberships', 'mem_0000000000000000000000000A', '{}', 'org_0000000000000000000000000A') $$,
  '22023', null, 'Ana cannot forge a memberships.delete entry'
);
select throws_ok(
  $$ select public.write_audit_entry('organizations.renamed_by_hand', null, null, '{}', 'org_0000000000000000000000000A') $$,
  '22023', null, 'an action that starts with a table name is refused'
);
select throws_ok(
  $$ select public.write_audit_entry('profile.viewed', 'users', 'usr_0000000000000000000000000A') $$,
  '22023', null, 'a subject type that is a table name is refused'
);
select throws_ok(
  $$ select public.write_audit_entry('ai.thing.update') $$,
  '22023', null, 'an action ending in .update is refused whatever comes before it'
);

-- Members of the organization read it; others do not.
set local request.jwt.claims to :'cy';
select is(
  (select count(*) from public.audit_log where id = (select id from w_ana)),
  1::bigint, 'Cy, a member of Org A, can read Ana''s entry'
);
select throws_ok(
  $$ select public.write_audit_entry('profile.viewed', null, null, '{}', null, 'user', 'usr_0000000000000000000000000A') $$,
  '42501', null, 'Cy cannot write as Ana'
);
select lives_ok(
  $$ select public.write_audit_entry('team.viewed', null, null, '{}', 'org_0000000000000000000000000A') $$,
  'Cy, a member, can write an entry for Org A as himself'
);

set local request.jwt.claims to :'ben';
select is_empty(
  $$ select id from public.audit_log where id = (select id from w_ana) $$,
  'Ben cannot read Ana''s entry'
);

-- Dee: signed in, not linked
set local request.jwt.claims to :'dee';
select throws_ok(
  $$ select public.write_audit_entry('profile.viewed') $$,
  '28000', null, 'an unlinked Auth account is refused as not signed in'
);
select throws_ok(
  $$ select public.write_audit_entry('profile.viewed', null, null, '{}', null, 'system', 'nightly-job') $$,
  '28000', null, 'an unlinked Auth account cannot claim a system actor'
);

-- anon
reset role;
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select throws_ok(
  $$ select public.write_audit_entry('profile.viewed') $$,
  '42501', null, 'anon cannot call write_audit_entry'
);

-- A user session cannot get a system actor by naming a job.
reset role;
set local role authenticated;
set local request.jwt.claims to :'ana';
select set_config('app.job', 'nightly-job', true);
create temp table w_ana_job as select public.write_audit_entry('job.pretended') as id;
select set_config('app.job', '', true);
reset role;
select results_eq(
  $$ select actor_type, actor_id from public.audit_log where id = (select id from w_ana_job) $$,
  $$ values ('user'::text, 'usr_0000000000000000000000000A'::text) $$,
  'Ana naming a job still writes as herself'
);

-- service_role: jobs
set local role service_role;
set local request.jwt.claims to '{"role":"service_role"}';
create temp table w_sys as
  select public.write_audit_entry('batch.run.finished', 'job_run', 'run_1', '{"ok":true}',
                                  'org_0000000000000000000000000B', 'system', 'nightly-job') as id;
create temp table w_sys_default as select public.write_audit_entry('batch.run.started') as id;
select set_config('app.job', 'named-job', true);
create temp table w_sys_named as select public.write_audit_entry('batch.run.named') as id;
select set_config('app.job', '', true);
create temp table w_sys_user as
  select public.write_audit_entry('batch.ran.for.user', null, null, '{}', null, 'user', 'usr_0000000000000000000000000B') as id;
select throws_ok(
  $$ select public.write_audit_entry('batch.ran', null, null, '{}', null, 'user', 'usr_00000000000000000000000000') $$,
  '22023', null, 'service_role cannot name a user that does not exist'
);
select throws_ok(
  $$ select public.write_audit_entry('batch.ran', null, null, '{}', null, 'user', 'someone') $$,
  '22023', null, 'service_role cannot name a user id that is not a usr_ id'
);
select throws_ok(
  $$ select public.write_audit_entry('batch.ran', null, null, '{}', null, 'system', 'Not A Job') $$,
  '23514', null, 'service_role cannot name a system actor with a bad name'
);
select throws_ok(
  $$ select public.write_audit_entry('batch.ran', null, null, '{}', null, 'robot', 'r2') $$,
  '23514', null, 'service_role cannot name an actor type other than user or system'
);
select throws_ok(
  $$ select public.write_audit_entry('batch.ran', null, null, '[]') $$,
  '22023', null, 'service_role is held to the metadata rules too'
);
select throws_ok(
  $$ select public.write_audit_entry('memberships.delete', 'memberships', 'mem_0000000000000000000000000A', '{}', 'org_0000000000000000000000000A') $$,
  '22023', null, 'service_role cannot forge a row-change entry either'
);
select throws_ok(
  $$ update public.audit_log set metadata = '{}' $$,
  '42501', null, 'service_role still cannot edit entries it wrote'
);
reset role;

select results_eq(
  $$ select source, actor_type, actor_id, db_role, org_id, subject_type, subject_id, metadata::text
     from public.audit_log where id = (select id from w_sys) $$,
  $$ values ('app'::text, 'system'::text, 'nightly-job'::text, 'service_role'::text,
             'org_0000000000000000000000000B'::text, 'job_run'::text, 'run_1'::text, '{"ok": true}'::text) $$,
  'service_role can write a named system actor for any organization'
);
select results_eq(
  $$ select actor_type, actor_id from public.audit_log where id = (select id from w_sys_default) $$,
  $$ values ('system'::text, 'service_role'::text) $$,
  'service_role with no actor named is the system actor "service_role"'
);
select results_eq(
  $$ select actor_type, actor_id from public.audit_log where id = (select id from w_sys_named) $$,
  $$ values ('system'::text, 'named-job'::text) $$,
  'service_role with a job set is recorded as that job'
);
select results_eq(
  $$ select actor_type, actor_id from public.audit_log where id = (select id from w_sys_user) $$,
  $$ values ('user'::text, 'usr_0000000000000000000000000B'::text) $$,
  'service_role can write on behalf of an existing user'
);

-- Postgres directly
create temp table w_pg as select public.write_audit_entry('migration.applied') as id;
select results_eq(
  $$ select actor_type, actor_id, db_role from public.audit_log where id = (select id from w_pg) $$,
  $$ values ('system'::text, 'postgres'::text, 'postgres'::text) $$,
  'postgres with no job named is the system actor "postgres"'
);

-- None of these wrote a domain event, and the refused calls wrote nothing.
select is(
  (select count(*) from public.domain_events),
  0::bigint, 'write_audit_entry emitted no domain events'
);
select is(
  (select count(*) from public.audit_log where source = 'app' and action like 'batch.%'),
  4::bigint, 'service_role''s four accepted calls wrote four entries and the refused ones none'
);
select is(
  (select count(*) from public.audit_log where source = 'app' and actor_id = 'usr_0000000000000000000000000A'),
  5::bigint, 'Ana''s accepted calls wrote five entries and the refused ones none'
);

-- The function is not open to every role.
select ok(not has_function_privilege('anon', 'public.write_audit_entry(text, text, text, jsonb, text, text, text)', 'EXECUTE'), 'anon has no execute on write_audit_entry');
select ok(has_function_privilege('authenticated', 'public.write_audit_entry(text, text, text, jsonb, text, text, text)', 'EXECUTE'), 'authenticated can execute write_audit_entry');
select ok(has_function_privilege('service_role', 'public.write_audit_entry(text, text, text, jsonb, text, text, text)', 'EXECUTE'), 'service_role can execute write_audit_entry');

select * from finish();
rollback;
