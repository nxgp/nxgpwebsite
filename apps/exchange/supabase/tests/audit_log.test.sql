-- audit_log: row triggers write the right entries, the actor is recorded the
-- right way, nobody can change or delete entries, and organizations only see
-- their own.
-- Fixtures insert as postgres, so every run starts with system/postgres entries
-- for them. Each check selects by subject, actor or action, never counts all rows.
begin;
create extension if not exists pgtap with schema extensions;
select plan(71);
\ir _fixtures.psql

-- A throwaway function so the test can ask who the actor would be from any role.
create function public.tmp_who() returns text
language sql stable security definer
set search_path = ''
as $$ select a.actor_type || ':' || a.actor_id from app.current_actor() a $$;
grant execute on function public.tmp_who() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- The fixtures' own inserts (as postgres) show what an insert entry looks like
-- ---------------------------------------------------------------------------

select results_eq(
  $$ select action, subject_type, subject_id, org_id, source, before is null, after ->> 'name'
     from public.audit_log where subject_id = 'org_0000000000000000000000000A' $$,
  $$ values ('organizations.insert'::text, 'organizations'::text, 'org_0000000000000000000000000A'::text,
             'org_0000000000000000000000000A'::text, 'row'::text, true, 'Org A'::text) $$,
  'inserting an organization writes one row entry: the org is the subject and the org_id, there is no before image and the new row is the after image'
);
select results_eq(
  $$ select action, subject_type, org_id, source, before is null, after ->> 'role'
     from public.audit_log where subject_id = 'mem_000000000000000000000000AC' $$,
  $$ values ('memberships.insert'::text, 'memberships'::text, 'org_0000000000000000000000000A'::text,
             'row'::text, true, 'member'::text) $$,
  'inserting a membership writes an entry whose org_id is the membership''s organization'
);
select results_eq(
  $$ select action, subject_type, org_id, source, before is null, after ->> 'email'
     from public.audit_log where subject_id = 'usr_0000000000000000000000000A' $$,
  $$ values ('users.insert'::text, 'users'::text, null::text, 'row'::text, true, 'ana@example.test'::text) $$,
  'inserting a user writes an entry with no org_id'
);
select ok(
  (select bool_and(tx_id = pg_current_xact_id()::text::bigint) from public.audit_log
   where subject_id in ('org_0000000000000000000000000A', 'mem_000000000000000000000000AC', 'usr_0000000000000000000000000A')),
  'entries carry the transaction id of the write that caused them'
);
select ok(
  (select bool_and(at = now()) from public.audit_log where subject_id = 'org_0000000000000000000000000A'),
  'entries are timestamped by the database'
);
select matches(
  (select id from public.audit_log where subject_id = 'org_0000000000000000000000000A'),
  '^aud_[0-9A-HJKMNP-TV-Z]{26}$', 'entry ids are aud_ ULIDs'
);

-- ---------------------------------------------------------------------------
-- Updates and deletes (as postgres, with nothing set: actor is the role)
-- ---------------------------------------------------------------------------

update public.organizations set name = 'Org A Two' where id = 'org_0000000000000000000000000A';
select results_eq(
  $$ select action, subject_type, org_id, source, before ->> 'name', after ->> 'name'
     from public.audit_log where action = 'organizations.update' and subject_id = 'org_0000000000000000000000000A' $$,
  $$ values ('organizations.update'::text, 'organizations'::text, 'org_0000000000000000000000000A'::text,
             'row'::text, 'Org A'::text, 'Org A Two'::text) $$,
  'updating an organization writes before and after images'
);
select results_eq(
  $$ select actor_type, actor_id, db_role from public.audit_log
     where action = 'organizations.update' and subject_id = 'org_0000000000000000000000000A' $$,
  $$ values ('system'::text, 'postgres'::text, 'postgres'::text) $$,
  'postgres with no job named is recorded as the system actor "postgres"'
);

-- Org E is a throwaway organization so Org A and Org B keep their members.
insert into public.organizations (id, kind, name, updated_at)
values ('org_000000000000000000000000EE', 'buyer', 'Org E', '2020-01-01');
insert into public.memberships (id, org_id, user_id, role)
values ('mem_000000000000000000000000EE', 'org_000000000000000000000000EE', 'usr_0000000000000000000000000B', 'member');
update public.memberships set role = 'approver' where id = 'mem_000000000000000000000000EE';
select results_eq(
  $$ select action, org_id, before ->> 'role', after ->> 'role'
     from public.audit_log where action = 'memberships.update' and subject_id = 'mem_000000000000000000000000EE' $$,
  $$ values ('memberships.update'::text, 'org_000000000000000000000000EE'::text, 'member'::text, 'approver'::text) $$,
  'changing a role writes a membership update with the org_id'
);

update public.users set name = 'Cy Two' where id = 'usr_0000000000000000000000000C';
select results_eq(
  $$ select action, org_id, before ->> 'name', after ->> 'name'
     from public.audit_log where action = 'users.update' and subject_id = 'usr_0000000000000000000000000C' $$,
  $$ values ('users.update'::text, null::text, 'Cy'::text, 'Cy Two'::text) $$,
  'updating a user writes an update with no org_id'
);

-- An update that changes only updated_at is not a change. Org E starts with an
-- old updated_at, so the touch trigger moves it and nothing else.
update public.organizations set name = name where id = 'org_000000000000000000000000EE';
select is(
  (select updated_at from public.organizations where id = 'org_000000000000000000000000EE'),
  now(), 'the touch trigger did move updated_at on Org E'
);
select is_empty(
  $$ select id from public.audit_log
     where action = 'organizations.update' and subject_id = 'org_000000000000000000000000EE' $$,
  'an update that only changes updated_at writes no entry'
);

delete from public.memberships where id = 'mem_000000000000000000000000EE';
select results_eq(
  $$ select action, org_id, before ->> 'role', after is null
     from public.audit_log where action = 'memberships.delete' and subject_id = 'mem_000000000000000000000000EE' $$,
  $$ values ('memberships.delete'::text, 'org_000000000000000000000000EE'::text, 'approver'::text, true) $$,
  'deleting a membership writes its before image and no after image'
);
delete from public.organizations where id = 'org_000000000000000000000000EE';
select results_eq(
  $$ select action, org_id, before ->> 'name', after is null
     from public.audit_log where action = 'organizations.delete' and subject_id = 'org_000000000000000000000000EE' $$,
  $$ values ('organizations.delete'::text, 'org_000000000000000000000000EE'::text, 'Org E'::text, true) $$,
  'deleting an organization writes its before image, and the entry stays after the org is gone'
);
insert into public.users (id, email) values ('usr_000000000000000000000000EE', 'eve@example.test');
delete from public.users where id = 'usr_000000000000000000000000EE';
select results_eq(
  $$ select action, org_id, before ->> 'email', after is null
     from public.audit_log where action = 'users.delete' and subject_id = 'usr_000000000000000000000000EE' $$,
  $$ values ('users.delete'::text, null::text, 'eve@example.test'::text, true) $$,
  'deleting a user writes its before image and no org_id'
);
select ok(
  (select bool_and(tx_id = pg_current_xact_id()::text::bigint) from public.audit_log
   where subject_id in ('org_0000000000000000000000000A', 'org_000000000000000000000000EE',
                        'mem_000000000000000000000000EE', 'usr_000000000000000000000000EE')),
  'update and delete entries carry the transaction id too'
);

-- ---------------------------------------------------------------------------
-- Actors
-- ---------------------------------------------------------------------------

-- Ana, through her JWT.
set local role authenticated;
set local request.jwt.claims to :'ana';
select is(public.tmp_who(), 'user:usr_0000000000000000000000000A', 'a signed-in, linked user is a user actor');
select public.update_my_name('Ana Via Jwt');
reset role;
select results_eq(
  $$ select actor_type, actor_id, auth_uid::text, db_role, org_id from public.audit_log
     where action = 'users.update' and after ->> 'name' = 'Ana Via Jwt' $$,
  $$ values ('user'::text, 'usr_0000000000000000000000000A'::text,
             '00000000-0000-4000-8000-00000000000a'::text, 'authenticated'::text, null::text) $$,
  'a change by Ana is recorded as her, with her Auth id and the authenticated role'
);

-- Ana cannot pose as a job: the user always wins.
set local role authenticated;
set local request.jwt.claims to :'ana';
select set_config('app.job', 'outbox-relay', true);
select set_config('request.headers', '{"x-nxgp-job":"outbox-relay"}', true);
select is(public.tmp_who(), 'user:usr_0000000000000000000000000A', 'Ana naming a job does not change her actor');
select public.update_my_name('Ana Posing');
reset role;
select results_eq(
  $$ select actor_type, actor_id from public.audit_log
     where action = 'users.update' and after ->> 'name' = 'Ana Posing' $$,
  $$ values ('user'::text, 'usr_0000000000000000000000000A'::text) $$,
  'Ana setting app.job and the job header is still recorded as the user'
);
select set_config('app.job', '', true);
select set_config('request.headers', '', true);

-- service_role, naming a job through the app.job setting.
set local role service_role;
set local request.jwt.claims to '{"role":"service_role"}';
select is(public.tmp_who(), 'system:service_role', 'service_role with no job named is the system actor "service_role"');
select set_config('app.job', 'outbox-relay', true);
update public.organizations set name = 'Renamed By Setting' where id = 'org_0000000000000000000000000B';
reset role;
select results_eq(
  $$ select actor_type, actor_id, db_role from public.audit_log
     where action = 'organizations.update' and after ->> 'name' = 'Renamed By Setting' $$,
  $$ values ('system'::text, 'outbox-relay'::text, 'service_role'::text) $$,
  'service_role with app.job set is recorded as that job'
);

-- service_role, naming a job through the request header (as the API does).
set local role service_role;
select set_config('app.job', '', true);
select set_config('request.headers', '{"x-nxgp-job":"header-job","accept":"application/json"}', true);
update public.organizations set name = 'Renamed By Header' where id = 'org_0000000000000000000000000B';
reset role;
select results_eq(
  $$ select actor_type, actor_id from public.audit_log
     where action = 'organizations.update' and after ->> 'name' = 'Renamed By Header' $$,
  $$ values ('system'::text, 'header-job'::text) $$,
  'service_role with the x-nxgp-job header is recorded as that job'
);

-- The setting wins over the header when both are given.
set local role service_role;
select set_config('app.job', 'setting-job', true);
update public.organizations set name = 'Renamed By Both' where id = 'org_0000000000000000000000000B';
reset role;
select results_eq(
  $$ select actor_id from public.audit_log
     where action = 'organizations.update' and after ->> 'name' = 'Renamed By Both' $$,
  $$ values ('setting-job'::text) $$,
  'when both are given, the app.job setting wins over the header'
);

-- An empty header counts as no job, like an empty setting.
set local role service_role;
select set_config('app.job', '', true);
select set_config('request.headers', '{"x-nxgp-job":""}', true);
select is(public.tmp_who(), 'system:service_role', 'service_role with an empty x-nxgp-job header is the system actor "service_role"');
select set_config('request.headers', '', true);
reset role;

-- Bad job names are refused before anything is written.
set local role service_role;
select set_config('app.job', 'Bad Job!', true);
select throws_ok(
  $$ update public.organizations set name = 'Bad Name Job' where id = 'org_0000000000000000000000000B' $$,
  '22023', null, 'a job name with capitals and punctuation is refused'
);
select set_config('app.job', repeat('a', 65), true);
select throws_ok(
  $$ update public.organizations set name = 'Long Job' where id = 'org_0000000000000000000000000B' $$,
  '22023', null, 'a job name over 64 characters is refused'
);
select set_config('app.job', '', true);
select set_config('request.headers', '{"x-nxgp-job":"9starts-with-digit"}', true);
select throws_ok(
  $$ update public.organizations set name = 'Header Job' where id = 'org_0000000000000000000000000B' $$,
  '22023', null, 'a bad job name in the header is refused too'
);
select set_config('request.headers', '', true);
reset role;
select is_empty(
  $$ select id from public.audit_log where after ->> 'name' in ('Bad Name Job', 'Long Job', 'Header Job') $$,
  'refused job names left no entries and no changes'
);
select is(
  (select name from public.organizations where id = 'org_0000000000000000000000000B'),
  'Renamed By Both', 'Org B kept its name through the refused renames'
);

-- Sessions that are not a linked user.
set local role authenticated;
set local request.jwt.claims to :'dee';
select is(public.tmp_who(), 'system:unlinked-session', 'a signed-in but unlinked Auth account is "unlinked-session"');
reset role;
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select is(public.tmp_who(), 'system:anonymous', 'anon is "anonymous"');
reset role;

-- ---------------------------------------------------------------------------
-- Append-only, for every role including the owner
-- ---------------------------------------------------------------------------

-- Ana (authenticated)
set local role authenticated;
set local request.jwt.claims to :'ana';
select throws_ok(
  $$ update public.audit_log set metadata = '{"x":1}' $$,
  '42501', null, 'authenticated cannot update audit entries'
);
select throws_ok($$ delete from public.audit_log $$, '42501', null, 'authenticated cannot delete audit entries');
select throws_ok($$ truncate public.audit_log $$, '42501', null, 'authenticated cannot truncate the audit log');
select throws_ok(
  $$ delete from public.audit_log where false $$,
  '42501', null, 'authenticated cannot run a delete that matches nothing'
);
select throws_ok(
  $$ insert into public.audit_log (source, actor_type, actor_id, db_role, action, subject_type, subject_id, after)
     values ('row', 'system', 'forger', 'authenticated', 'x.insert', 'x', 'x', '{}') $$,
  '42501', null, 'authenticated cannot insert audit entries directly'
);
reset role;

-- service_role
set local role service_role;
set local request.jwt.claims to '{"role":"service_role"}';
select throws_ok(
  $$ update public.audit_log set metadata = '{"x":1}' $$,
  '42501', null, 'service_role cannot update audit entries'
);
select throws_ok($$ delete from public.audit_log $$, '42501', null, 'service_role cannot delete audit entries');
select throws_ok($$ truncate public.audit_log $$, '42501', null, 'service_role cannot truncate the audit log');
select throws_ok(
  $$ delete from public.audit_log where false $$,
  '42501', null, 'service_role cannot run a delete that matches nothing'
);
select throws_ok(
  $$ insert into public.audit_log (source, actor_type, actor_id, db_role, action, subject_type, subject_id, after)
     values ('row', 'system', 'forger', 'service_role', 'x.insert', 'x', 'x', '{}') $$,
  '42501', null, 'service_role cannot insert audit entries directly'
);
reset role;

-- postgres, the owner
select throws_ok(
  $$ update public.audit_log set metadata = '{"x":1}' $$,
  '42501', 'audit_log is append-only', 'even the owner cannot update audit entries'
);
select throws_ok(
  $$ delete from public.audit_log $$,
  '42501', 'audit_log is append-only', 'even the owner cannot delete audit entries'
);
select throws_ok(
  $$ truncate public.audit_log $$,
  '42501', 'audit_log is append-only', 'even the owner cannot truncate the audit log'
);
select throws_ok(
  $$ delete from public.audit_log where false $$,
  '42501', 'audit_log is append-only', 'even the owner cannot run a delete that matches nothing'
);
select throws_ok(
  $$ update public.audit_log set metadata = '{}' where false $$,
  '42501', 'audit_log is append-only', 'even the owner cannot run an update that matches nothing'
);
select throws_ok(
  $$ truncate public.audit_log cascade $$,
  '42501', 'audit_log is append-only', 'truncate ... cascade is refused too'
);

-- ---------------------------------------------------------------------------
-- Organizations see only their own entries
-- ---------------------------------------------------------------------------

select isnt_empty(
  $$ select id from public.audit_log where subject_type = 'users' $$,
  'there are users-table entries to hide (checked as the owner)'
);
select isnt_empty(
  $$ select id from public.audit_log where org_id = 'org_0000000000000000000000000B' $$,
  'there are Org B entries to hide (checked as the owner)'
);

set local role authenticated;
set local request.jwt.claims to :'ana';
select results_eq(
  $$ select distinct org_id from public.audit_log $$,
  $$ values ('org_0000000000000000000000000A'::text) $$,
  'Ana sees entries for Org A only'
);
select is(
  (select count(*) from public.audit_log where org_id is null or subject_type = 'users'),
  0::bigint, 'Ana sees no users-table entries'
);
select isnt_empty(
  $$ select id from public.audit_log where action = 'memberships.insert' $$,
  'Ana can read her organization''s membership entries'
);

set local request.jwt.claims to :'cy';
select results_eq(
  $$ select distinct org_id from public.audit_log $$,
  $$ values ('org_0000000000000000000000000A'::text) $$,
  'Cy, a member, sees entries for Org A only'
);
select is(
  (select count(*) from public.audit_log where org_id is null or subject_type = 'users'),
  0::bigint, 'Cy sees no users-table entries'
);

set local request.jwt.claims to :'ben';
select results_eq(
  $$ select distinct org_id from public.audit_log $$,
  $$ values ('org_0000000000000000000000000B'::text) $$,
  'Ben sees entries for Org B only'
);
select is(
  (select count(*) from public.audit_log where org_id is null or subject_type = 'users'),
  0::bigint, 'Ben sees no users-table entries'
);
select is_empty(
  $$ select id from public.audit_log where org_id = 'org_0000000000000000000000000A' $$,
  'Ben cannot read Org A entries by org_id'
);
select is_empty(
  $$ select id from public.audit_log where subject_id = 'org_0000000000000000000000000A' $$,
  'Ben cannot read Org A entries by subject'
);

set local request.jwt.claims to :'dee';
select is_empty($$ select id from public.audit_log $$, 'Dee, not linked to a user, sees no entries');

reset role;
set local role anon;
select throws_ok($$ select id from public.audit_log $$, '42501', null, 'anon cannot read the audit log');
select throws_ok(
  $$ insert into public.audit_log (source, actor_type, actor_id, db_role, action, subject_type, subject_id, after)
     values ('row', 'system', 'forger', 'anon', 'x.insert', 'x', 'x', '{}') $$,
  '42501', null, 'anon cannot write the audit log'
);
reset role;

-- ---------------------------------------------------------------------------
-- Shape checks (as the owner)
-- ---------------------------------------------------------------------------

select throws_ok(
  $$ insert into public.audit_log (source, actor_type, actor_id, db_role, action, metadata)
     values ('app', 'system', 'job', 'postgres', 'ok.action', '[]') $$,
  '23514', null, 'metadata must be a JSON object'
);
select throws_ok(
  $$ insert into public.audit_log (source, actor_type, actor_id, db_role, action)
     values ('app', 'system', 'job', 'postgres', 'NoDots') $$,
  '23514', null, 'an action must be dotted lowercase words'
);
select throws_ok(
  $$ insert into public.audit_log (source, actor_type, actor_id, db_role, action)
     values ('app', 'user', 'not-a-user-id', 'postgres', 'ok.action') $$,
  '23514', null, 'a user actor must have a usr_ id'
);
select throws_ok(
  $$ insert into public.audit_log (source, actor_type, actor_id, db_role, action)
     values ('app', 'system', 'Has Spaces', 'postgres', 'ok.action') $$,
  '23514', null, 'a system actor must be a job-style name'
);
select throws_ok(
  $$ insert into public.audit_log (source, actor_type, actor_id, db_role, action, subject_type)
     values ('app', 'system', 'job', 'postgres', 'ok.action', 'thing') $$,
  '23514', null, 'a subject type needs a subject id'
);
select throws_ok(
  $$ insert into public.audit_log (source, actor_type, actor_id, db_role, action, before)
     values ('app', 'system', 'job', 'postgres', 'ok.action', '{}') $$,
  '23514', null, 'an app entry carries no before or after image'
);
select throws_ok(
  $$ insert into public.audit_log (source, actor_type, actor_id, db_role, action, subject_type, subject_id)
     values ('row', 'system', 'job', 'postgres', 'ok.insert', 'thing', 'x') $$,
  '23514', null, 'a row entry must carry a before or after image'
);
select throws_ok(
  $$ insert into public.audit_log (id, source, actor_type, actor_id, db_role, action)
     values ('aud_short', 'app', 'system', 'job', 'postgres', 'ok.action') $$,
  '23514', null, 'an entry id must be an aud_ ULID'
);
select throws_ok(
  $$ insert into public.audit_log (source, actor_type, actor_id, db_role, action, org_id)
     values ('app', 'system', 'job', 'postgres', 'ok.action', 'not-an-org') $$,
  '23514', null, 'org_id must be an org_ id'
);

select * from finish();
rollback;
