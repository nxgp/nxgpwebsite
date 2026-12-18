-- Every service function writes its audit entries and exactly one domain event
-- in the same transaction as the change, as the signed-in user. A failed or
-- rolled-back write leaves none of them, and a no-op writes nothing.
-- (All statements in this file share one top-level transaction, so every row
-- written here has the same tx_id as pg_current_xact_id(). The rollback proof
-- is the forced failures and the savepoint below.)
begin;
create extension if not exists pgtap with schema extensions;
select plan(59);
\ir _fixtures.psql

-- ---------------------------------------------------------------------------
-- create_organization
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims to :'ben';
create temp table made as select * from public.create_organization('Ben Studio Two');
grant select on made to authenticated;
reset role;

select results_eq(
  $$ select action, subject_type, actor_type, actor_id, db_role, org_id, source
     from public.audit_log where org_id = (select id from made) order by action $$,
  $$ values ('memberships.insert'::text, 'memberships'::text, 'user'::text, 'usr_0000000000000000000000000B'::text,
             'authenticated'::text, (select id from made), 'row'::text),
            ('organizations.insert'::text, 'organizations'::text, 'user'::text, 'usr_0000000000000000000000000B'::text,
             'authenticated'::text, (select id from made), 'row'::text) $$,
  'create_organization writes an organization entry and an owner membership entry, both as Ben'
);
select results_eq(
  $$ select type, subject_type, subject_id, org_id, actor_type, actor_id,
            payload = jsonb_build_object('name', 'Ben Studio Two', 'kind', 'buyer',
                                         'owner_user_id', 'usr_0000000000000000000000000B')
     from public.domain_events where org_id = (select id from made) $$,
  $$ values ('organization.created'::text, 'organization'::text, (select id from made), (select id from made),
             'user'::text, 'usr_0000000000000000000000000B'::text, true) $$,
  'create_organization emits exactly one organization.created event, as Ben, with the new org''s details'
);
select is(
  (select count(distinct tx_id) from (
     select tx_id from public.audit_log where org_id = (select id from made)
     union all
     select tx_id from public.domain_events where org_id = (select id from made)) t),
  1::bigint, 'the audit entries and the event of one create_organization share one transaction id'
);
select ok(
  (select bool_and(tx_id = pg_current_xact_id()::text::bigint) from (
     select tx_id from public.audit_log where org_id = (select id from made)
     union all
     select tx_id from public.domain_events where org_id = (select id from made)) t),
  'and that transaction id is the transaction of the write'
);

-- ---------------------------------------------------------------------------
-- rename_organization
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims to :'ana';
select is(
  (select name from public.rename_organization('org_0000000000000000000000000A', 'Org A Renamed')),
  'Org A Renamed', 'Ana renames Org A'
);
reset role;

select results_eq(
  $$ select action, subject_id, org_id, actor_type, actor_id, db_role, before ->> 'name', after ->> 'name'
     from public.audit_log
     where org_id = 'org_0000000000000000000000000A' and actor_id = 'usr_0000000000000000000000000A' $$,
  $$ values ('organizations.update'::text, 'org_0000000000000000000000000A'::text, 'org_0000000000000000000000000A'::text,
             'user'::text, 'usr_0000000000000000000000000A'::text, 'authenticated'::text, 'Org A'::text, 'Org A Renamed'::text) $$,
  'rename_organization writes exactly one organization update entry, as Ana, with before and after names'
);
select results_eq(
  $$ select type, subject_type, subject_id, org_id, actor_type, actor_id, payload = '{"name":"Org A Renamed"}'::jsonb
     from public.domain_events where org_id = 'org_0000000000000000000000000A' $$,
  $$ values ('organization.renamed'::text, 'organization'::text, 'org_0000000000000000000000000A'::text,
             'org_0000000000000000000000000A'::text, 'user'::text, 'usr_0000000000000000000000000A'::text, true) $$,
  'rename_organization emits exactly one organization.renamed event, as Ana'
);
select is(
  (select count(distinct tx_id) from (
     select tx_id from public.audit_log
       where org_id = 'org_0000000000000000000000000A' and actor_id = 'usr_0000000000000000000000000A'
     union all
     select tx_id from public.domain_events where org_id = 'org_0000000000000000000000000A') t),
  1::bigint, 'the rename''s audit entry and event share one transaction id'
);
select ok(
  (select bool_and(tx_id = pg_current_xact_id()::text::bigint) from public.domain_events
   where org_id = 'org_0000000000000000000000000A'),
  'and that transaction id is the transaction of the write'
);

-- A no-op rename writes neither.
set local role authenticated;
set local request.jwt.claims to :'ana';
select is(
  (select name from public.rename_organization('org_0000000000000000000000000A', 'Org A Renamed')),
  'Org A Renamed', 'renaming to the current name returns the organization'
);
select is(
  (select name from public.rename_organization('org_0000000000000000000000000A', E'  Org A Renamed\t')),
  'Org A Renamed', 'renaming to the current name with padding returns the organization'
);
reset role;
select is(
  (select count(*) from public.audit_log
   where org_id = 'org_0000000000000000000000000A' and actor_id = 'usr_0000000000000000000000000A'),
  1::bigint, 'a no-op rename wrote no audit entry'
);
select is(
  (select count(*) from public.domain_events where org_id = 'org_0000000000000000000000000A'),
  1::bigint, 'a no-op rename emitted no event'
);

-- Refused writes leave nothing: remember the totals, then try some.
create temp table baseline as
  select (select count(*) from public.audit_log) as audit_rows,
         (select count(*) from public.domain_events) as events,
         (select count(*) from public.organizations) as orgs,
         (select count(*) from public.memberships) as members,
         (select count(*) from public.users) as people;

set local role authenticated;
set local request.jwt.claims to :'cy';
select throws_ok(
  $$ select public.rename_organization('org_0000000000000000000000000A', 'Cy was here') $$,
  '42501', null, 'Cy, a member, cannot rename Org A'
);
set local request.jwt.claims to :'ben';
select throws_ok(
  $$ select public.rename_organization('org_0000000000000000000000000A', 'Ben was here') $$,
  '42501', null, 'Ben cannot rename Org A'
);
select throws_ok(
  $$ select public.rename_organization('org_0000000000000000000000000B', '  ') $$,
  '23514', null, 'a blank rename is refused'
);
select throws_ok(
  $$ select public.create_organization('Pub', 'publisher') $$,
  '42501', null, 'a publisher organization is refused'
);
set local request.jwt.claims to :'dee';
select throws_ok(
  $$ select public.create_organization('Dee Co') $$,
  '28000', null, 'an unlinked account cannot create an organization'
);
select throws_ok(
  $$ select public.update_my_name('Dee') $$,
  '28000', null, 'an unlinked account cannot set a name'
);
reset role;

select is(
  (select count(*) from public.audit_log), (select audit_rows from baseline),
  'refused writes added no audit entries'
);
select is(
  (select count(*) from public.domain_events), (select events from baseline),
  'refused writes emitted no events'
);
select is(
  (select name from public.organizations where id = 'org_0000000000000000000000000A'),
  'Org A Renamed', 'and Org A kept the owner''s name'
);

-- ---------------------------------------------------------------------------
-- update_my_name
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims to :'ana';
select is((select name from public.update_my_name('Ana Two')), 'Ana Two', 'Ana changes her name');
reset role;

select results_eq(
  $$ select action, subject_id, org_id, actor_type, actor_id, db_role, before ->> 'name', after ->> 'name'
     from public.audit_log
     where subject_id = 'usr_0000000000000000000000000A' and actor_id = 'usr_0000000000000000000000000A' $$,
  $$ values ('users.update'::text, 'usr_0000000000000000000000000A'::text, null::text, 'user'::text,
             'usr_0000000000000000000000000A'::text, 'authenticated'::text, 'Ana'::text, 'Ana Two'::text) $$,
  'update_my_name writes exactly one user update entry, as Ana, with no org_id'
);
select results_eq(
  $$ select type, subject_type, subject_id, org_id, actor_type, actor_id, payload = '{"name":"Ana Two"}'::jsonb
     from public.domain_events where subject_id = 'usr_0000000000000000000000000A' $$,
  $$ values ('user.renamed'::text, 'user'::text, 'usr_0000000000000000000000000A'::text, null::text,
             'user'::text, 'usr_0000000000000000000000000A'::text, true) $$,
  'update_my_name emits exactly one user.renamed event, as Ana'
);
select is(
  (select count(distinct tx_id) from (
     select tx_id from public.audit_log
       where subject_id = 'usr_0000000000000000000000000A' and actor_id = 'usr_0000000000000000000000000A'
     union all
     select tx_id from public.domain_events where subject_id = 'usr_0000000000000000000000000A') t),
  1::bigint, 'the name change''s audit entry and event share one transaction id'
);
select ok(
  (select bool_and(tx_id = pg_current_xact_id()::text::bigint) from public.domain_events
   where subject_id = 'usr_0000000000000000000000000A'),
  'and that transaction id is the transaction of the write'
);

set local role authenticated;
set local request.jwt.claims to :'ana';
select is((select name from public.update_my_name('Ana Two')), 'Ana Two', 'setting the current name again returns the user');
select is((select name from public.update_my_name(E'\tAna Two  ')), 'Ana Two', 'setting the current name with padding returns the user');
reset role;
select is(
  (select count(*) from public.audit_log
   where subject_id = 'usr_0000000000000000000000000A' and actor_id = 'usr_0000000000000000000000000A'),
  1::bigint, 'a no-op name change wrote no audit entry'
);
select is(
  (select count(*) from public.domain_events where subject_id = 'usr_0000000000000000000000000A'),
  1::bigint, 'a no-op name change emitted no event'
);

-- A blank name clears the name; clearing it twice is a no-op the second time.
set local role authenticated;
set local request.jwt.claims to :'ana';
select is((select name from public.update_my_name('   ')), null, 'a blank name clears Ana''s name');
select is((select name from public.update_my_name('')), null, 'clearing an already empty name returns the user');
reset role;
select results_eq(
  $$ select payload = '{"name":null}'::jsonb from public.domain_events
     where subject_id = 'usr_0000000000000000000000000A' order by occurred_at desc, id desc limit 1 $$,
  $$ values (true) $$,
  'clearing a name emits an event with a null name'
);
select is(
  (select count(*) from public.domain_events where subject_id = 'usr_0000000000000000000000000A'),
  2::bigint, 'clearing a name twice emitted one event, not two'
);

-- ---------------------------------------------------------------------------
-- Rolled back: nothing is left when the write does not complete
-- ---------------------------------------------------------------------------

drop table baseline;
create temp table baseline as
  select (select count(*) from public.audit_log) as audit_rows,
         (select count(*) from public.domain_events) as events,
         (select count(*) from public.organizations) as orgs,
         (select count(*) from public.memberships) as members,
         (select count(*) from public.users) as people;

-- 1. A test-only trigger makes the owner membership insert fail inside
--    create_organization, after the organization and its audit entry were written.
create function public.tmp_force_failure() returns trigger
language plpgsql
set search_path = ''
as $$ begin raise exception 'forced failure' using errcode = 'P0001'; end $$;
create trigger tmp_fail_membership before insert on public.memberships
  for each row execute function public.tmp_force_failure();

set local role authenticated;
set local request.jwt.claims to :'ben';
select throws_ok(
  $$ select public.create_organization('Doomed Org') $$,
  'P0001', 'forced failure', 'the forced failure reaches the caller'
);
reset role;
select is((select count(*) from public.organizations where name = 'Doomed Org'), 0::bigint,
  'after the failure there is no organization');
select is((select count(*) from public.audit_log), (select audit_rows from baseline),
  'after the failure there is no audit entry, including the one the organization insert wrote');
select is((select count(*) from public.domain_events), (select events from baseline),
  'after the failure there is no event');
select is((select count(*) from public.memberships), (select members from baseline),
  'after the failure there is no membership');
drop trigger tmp_fail_membership on public.memberships;

-- 2. A test-only trigger makes the event insert itself fail: the change, its
--    membership and all their audit entries go with it.
create trigger tmp_fail_event before insert on public.domain_events
  for each row execute function public.tmp_force_failure();

set local role authenticated;
set local request.jwt.claims to :'ana';
select throws_ok(
  $$ select public.rename_organization('org_0000000000000000000000000A', 'Never Stored') $$,
  'P0001', 'forced failure', 'a failing event insert reaches the caller'
);
select throws_ok(
  $$ select public.update_my_name('Never Stored') $$,
  'P0001', 'forced failure', 'a failing event insert fails a name change too'
);
set local request.jwt.claims to :'ben';
select throws_ok(
  $$ select public.create_organization('Never Created') $$,
  'P0001', 'forced failure', 'a failing event insert fails create_organization'
);
reset role;
select is((select name from public.organizations where id = 'org_0000000000000000000000000A'), 'Org A Renamed',
  'the rename did not happen when its event could not be written');
select is((select count(*) from public.organizations where name = 'Never Created'), 0::bigint,
  'the organization was not created when its event could not be written');
select is((select count(*) from public.users where name = 'Never Stored'), 0::bigint,
  'the name change did not happen when its event could not be written');
select is((select count(*) from public.audit_log), (select audit_rows from baseline),
  'and none of their audit entries remain');
drop trigger tmp_fail_event on public.domain_events;

-- 3. A write that succeeded, inside a savepoint that is then rolled back.
savepoint before_write;
set local role authenticated;
set local request.jwt.claims to :'ben';
create temp table made_again as select * from public.create_organization('Savepoint Org');
reset role;
select is(
  (select count(*) from public.domain_events where org_id = (select id from made_again)),
  1::bigint, 'inside the savepoint the write did emit its event'
);
select is(
  (select count(*) from public.audit_log where org_id = (select id from made_again)),
  2::bigint, 'inside the savepoint the write did write its two audit entries'
);
rollback to savepoint before_write;
select is((select count(*) from public.organizations where name = 'Savepoint Org'), 0::bigint,
  'after rolling back to the savepoint the organization is gone');
select is((select count(*) from public.audit_log), (select audit_rows from baseline),
  'after rolling back to the savepoint no audit entries remain');
select is((select count(*) from public.domain_events), (select events from baseline),
  'after rolling back to the savepoint no event remains');
select is((select count(*) from public.memberships), (select members from baseline),
  'after rolling back to the savepoint no membership remains');

-- These three act for a signed-in user: service_role has no execute on them.
select ok(not has_function_privilege('service_role', 'public.create_organization(text, public.org_kind)', 'EXECUTE'), 'service_role has no execute on create_organization');
select ok(not has_function_privilege('service_role', 'public.rename_organization(text, text)', 'EXECUTE'), 'service_role has no execute on rename_organization');
select ok(not has_function_privilege('service_role', 'public.update_my_name(text)', 'EXECUTE'), 'service_role has no execute on update_my_name');
select ok(has_function_privilege('authenticated', 'public.create_organization(text, public.org_kind)', 'EXECUTE'), 'authenticated can execute create_organization');
select ok(has_function_privilege('authenticated', 'public.rename_organization(text, text)', 'EXECUTE'), 'authenticated can execute rename_organization');
select ok(has_function_privilege('authenticated', 'public.update_my_name(text)', 'EXECUTE'), 'authenticated can execute update_my_name');

select * from finish();
rollback;
