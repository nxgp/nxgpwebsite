-- Account types and public.complete_sign_up(): who may hold which type, which
-- sign-in methods each type allows, the name rules, and that every change is
-- audited and emits one user.signed_up event in its own transaction while a
-- refused or repeated call writes nothing. Account types grant no data access.
-- (All statements in this file share one top-level transaction, so every row
-- written here has the same tx_id as pg_current_xact_id().)
begin;
create extension if not exists pgtap with schema extensions;
select plan(84);
\ir _fixtures.psql
\ir _fixtures_accounts.psql

-- ---------------------------------------------------------------------------
-- The table
-- ---------------------------------------------------------------------------

select enum_has_labels('public', 'account_type', array['developer', 'client', 'publisher', 'staff'],
  'account_type has exactly the four labels');
select col_is_pk('public', 'user_account_types', 'id', 'user_account_types has an id primary key');
select is(
  (select pg_get_constraintdef(oid) from pg_constraint
   where conrelid = 'public.user_account_types'::regclass and contype = 'u'),
  'UNIQUE (user_id, account_type)', 'a user holds each type at most once'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.user_account_types'::regclass),
  'user_account_types has row-level security on'
);
select throws_ok(
  $$ insert into public.user_account_types (id, user_id, account_type, source)
     values ('uat_bad', 'usr_00000000000000000000000N01', 'publisher', 'invitation') $$,
  '23514', null, 'an id without the uat_ prefix and a ULID is refused'
);
select throws_ok(
  $$ insert into public.user_account_types (user_id, account_type, source)
     values ('usr_00000000000000000000000W01', 'publisher', 'invitation') $$,
  '23505', null, 'the same user and type twice is refused'
);

-- ---------------------------------------------------------------------------
-- Eve signs up as a developer: a users row, one type row, audit entries and
-- one event, all in one transaction
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims to :'eve';
create temp table eve_user as select * from public.complete_sign_up('developer', 'Eve Example');
grant select on eve_user to authenticated;
reset role;

select matches(
  (select id from eve_user), '^usr_[0-9A-HJKMNP-TV-Z]{26}$',
  'Eve gets a usr_ id'
);
select results_eq(
  $$ select auth_user_id::text, email, name from public.users where id = (select id from eve_user) $$,
  $$ values ('00000000-0000-4000-8000-00000000000e'::text, 'eve@example.test'::text, 'Eve Example'::text) $$,
  'the users row is linked to Eve''s Auth account, with her email in lower case and her name'
);
select results_eq(
  $$ select account_type::text, source, id ~ '^uat_[0-9A-HJKMNP-TV-Z]{26}$'
     from public.user_account_types where user_id = (select id from eve_user) $$,
  $$ values ('developer'::text, 'self_serve'::text, true) $$,
  'Eve holds exactly one type row: developer, self_serve, with a uat_ id'
);

-- The actor on the users.insert entry is the new user: by the time the row
-- trigger runs, the row exists and the Auth account resolves to it.
select results_eq(
  $$ select action, subject_type, actor_type, actor_id, db_role, org_id, source,
            before is null, after ->> 'email', tx_id = pg_current_xact_id()::text::bigint
     from public.audit_log where action = 'users.insert' and subject_id = (select id from eve_user) $$,
  $$ values ('users.insert'::text, 'users'::text, 'user'::text, (select id from eve_user), 'authenticated'::text,
             null::text, 'row'::text, true, 'eve@example.test'::text, true) $$,
  'the users.insert entry is recorded with actor user:<Eve''s new id>, no org, in this transaction'
);
select results_eq(
  $$ select action, subject_type, actor_type, actor_id, db_role, org_id, source,
            after ->> 'account_type', tx_id = pg_current_xact_id()::text::bigint
     from public.audit_log
     where subject_id = (select id from public.user_account_types where user_id = (select id from eve_user)) $$,
  $$ values ('user_account_types.insert'::text, 'user_account_types'::text, 'user'::text, (select id from eve_user),
             'authenticated'::text, null::text, 'row'::text, 'developer'::text, true) $$,
  'the type row''s insert is audited as Eve, no org, in this transaction'
);
select results_eq(
  $$ select type, subject_type, subject_id, org_id, actor_type, actor_id,
            payload = '{"account_type":"developer"}'::jsonb, tx_id = pg_current_xact_id()::text::bigint
     from public.domain_events where subject_id = (select id from eve_user) $$,
  $$ values ('user.signed_up'::text, 'user'::text, (select id from eve_user), null::text, 'user'::text,
             (select id from eve_user), true, true) $$,
  'exactly one user.signed_up event, about Eve, no org, as Eve, with the account type, in this transaction'
);
select is(
  (select count(distinct tx_id) from (
     select tx_id from public.audit_log
       where subject_id in (select id from eve_user union
                            select id from public.user_account_types where user_id = (select id from eve_user))
     union all
     select tx_id from public.domain_events where subject_id = (select id from eve_user)) t),
  1::bigint, 'Eve''s two audit entries and her event share one transaction id'
);

-- ---------------------------------------------------------------------------
-- Eve again: same row, nothing written
-- ---------------------------------------------------------------------------

create temp table base_repeat as
  select (select count(*) from public.audit_log) as audit_rows,
         (select count(*) from public.domain_events) as events;

set local role authenticated;
set local request.jwt.claims to :'eve';
select is(
  (select id from public.complete_sign_up('developer')), (select id from eve_user),
  'Eve asking for developer again gets the same users row'
);
select is(
  (select name from public.complete_sign_up('developer', 'Another Name')), 'Eve Example',
  'and a name given the second time does not replace the stored one'
);
reset role;
select is((select count(*) from public.users where lower(email) = 'eve@example.test'), 1::bigint,
  'there is still one users row for Eve');
select is((select count(*) from public.user_account_types where user_id = (select id from eve_user)), 1::bigint,
  'there is still one type row for Eve');
select is((select count(*) from public.audit_log), (select audit_rows from base_repeat),
  'the repeat calls wrote no audit entry');
select is((select count(*) from public.domain_events), (select events from base_repeat),
  'the repeat calls emitted no event');

-- ---------------------------------------------------------------------------
-- Refused calls leave nothing: remember the totals, then try them all
-- ---------------------------------------------------------------------------

create temp table base_refused as
  select (select count(*) from public.audit_log) as audit_rows,
         (select count(*) from public.domain_events) as events,
         (select count(*) from public.users) as people,
         (select count(*) from public.user_account_types) as types;

set local role authenticated;
set local request.jwt.claims to :'eve';
select throws_ok($$ select public.complete_sign_up('client') $$,
  '23505', null, 'Eve, a developer, cannot become a client');
select throws_ok($$ select public.complete_sign_up(null::public.account_type) $$,
  '22023', null, 'no account type is refused as invalid');
set local request.jwt.claims to :'fay';
select throws_ok($$ select public.complete_sign_up('developer') $$,
  '42501', null, 'Fay, whose email is not confirmed, is refused');
set local request.jwt.claims to :'hal';
select throws_ok($$ select public.complete_sign_up('staff') $$,
  '42501', 'this account type is by invitation only', 'staff is by invitation only');
select throws_ok($$ select public.complete_sign_up('publisher') $$,
  '42501', 'this account type is by invitation only', 'publisher is by invitation only');
-- Ben has an email identity, so only the invitation-only check can refuse him.
set local request.jwt.claims to :'ben';
select throws_ok($$ select public.complete_sign_up('staff') $$,
  '42501', 'this account type is by invitation only', 'an email-only user cannot take staff');
select throws_ok($$ select public.complete_sign_up('publisher') $$,
  '42501', 'this account type is by invitation only', 'an email-only user cannot take publisher');
set local request.jwt.claims to :'ned';
select throws_ok($$ select public.complete_sign_up('developer') $$,
  '23505', null, 'Ned, whose email belongs to another account, is refused');
set local request.jwt.claims to :'kim';
select throws_ok($$ select public.complete_sign_up('client') $$,
  '42501', null, 'Kim (email + github) cannot be a client: github is developer only');
set local request.jwt.claims to :'ola';
select throws_ok($$ select public.complete_sign_up('developer') $$,
  '42501', null, 'Ola (google) cannot be a developer');
set local request.jwt.claims to :'jon';
select throws_ok($$ select public.complete_sign_up('developer') $$,
  '42501', null, 'Jon (email + google + github) cannot be a developer: google is client only');
select throws_ok($$ select public.complete_sign_up('client') $$,
  '42501', null, 'Jon cannot be a client either: github is developer only');
set local request.jwt.claims to :'lou';
select throws_ok($$ select public.complete_sign_up('developer') $$,
  '42501', null, 'Lou, with no sign-in method at all, is refused');
set local request.jwt.claims to :'sam';
select throws_ok($$ select public.complete_sign_up('developer') $$,
  '42501', null, 'Sam, a staff user, cannot take another type');
set local request.jwt.claims to :'nosub';
select throws_ok($$ select public.complete_sign_up('developer') $$,
  '28000', null, 'a signed-in role with no sub is refused as not signed in');
reset role;
set local role anon;
select throws_ok($$ select public.complete_sign_up('developer') $$,
  '42501', null, 'anon cannot execute complete_sign_up');
reset role;

select is((select count(*) from public.audit_log), (select audit_rows from base_refused),
  'refused calls added no audit entries');
select is((select count(*) from public.domain_events), (select events from base_refused),
  'refused calls emitted no events');
select is((select count(*) from public.users), (select people from base_refused),
  'refused calls created no users');
select is((select count(*) from public.user_account_types), (select types from base_refused),
  'refused calls added no types');

-- ---------------------------------------------------------------------------
-- Gus: an unlinked users row is linked, not duplicated
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims to :'gus';
create temp table gus_user as select * from public.complete_sign_up('client', 'Gus Replacement');
grant select on gus_user to authenticated;
reset role;

select results_eq(
  $$ select id, auth_user_id::text, email, name from gus_user $$,
  $$ values ('usr_00000000000000000000000G01'::text, '00000000-0000-4000-8000-000000000010'::text,
             'Gus@Example.Test'::text, 'Gus Original'::text) $$,
  'Gus is linked to the existing row, same id, with the stored name and email kept'
);
select results_eq(
  $$ select account_type::text, source from public.user_account_types
     where user_id = 'usr_00000000000000000000000G01' $$,
  $$ values ('client'::text, 'self_serve'::text) $$,
  'Gus holds client'
);
select results_eq(
  $$ select action, actor_type, actor_id, before ->> 'auth_user_id', after ->> 'auth_user_id'
     from public.audit_log
     where actor_id = 'usr_00000000000000000000000G01'
       and subject_id in ('usr_00000000000000000000000G01',
                          (select id from public.user_account_types where user_id = 'usr_00000000000000000000000G01'))
     order by action $$,
  $$ values ('user_account_types.insert'::text, 'user'::text, 'usr_00000000000000000000000G01'::text, null::text, null::text),
            ('users.update'::text, 'user'::text, 'usr_00000000000000000000000G01'::text, null::text,
             '00000000-0000-4000-8000-000000000010'::text) $$,
  'linking writes a users.update entry and a type insert entry, both as Gus'
);
select results_eq(
  $$ select type, subject_id, actor_id, payload = '{"account_type":"client"}'::jsonb
     from public.domain_events where subject_id = 'usr_00000000000000000000000G01' $$,
  $$ values ('user.signed_up'::text, 'usr_00000000000000000000000G01'::text, 'usr_00000000000000000000000G01'::text, true) $$,
  'and exactly one user.signed_up event'
);

-- ---------------------------------------------------------------------------
-- The provider matrix (OAuth identities exist only as fixtures here)
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims to :'hal';
select is((select email from public.complete_sign_up('developer')), 'hal@example.test',
  'Hal (github) can be a developer');
set local request.jwt.claims to :'ida';
select is((select email from public.complete_sign_up('client')), 'ida@example.test',
  'Ida (google) can be a client');
set local request.jwt.claims to :'mia';
select is((select email from public.complete_sign_up('client')), 'mia@example.test',
  'Mia (azure) can be a client');
reset role;
select results_eq(
  $$ select u.email, t.account_type::text, t.source
     from public.user_account_types t join public.users u on u.id = t.user_id
     where u.email in ('hal@example.test', 'ida@example.test', 'mia@example.test') order by u.email $$,
  $$ values ('hal@example.test'::text, 'developer'::text, 'self_serve'::text),
            ('ida@example.test'::text, 'client'::text, 'self_serve'::text),
            ('mia@example.test'::text, 'client'::text, 'self_serve'::text) $$,
  'and each holds just that type'
);

-- Hal is linked now, with no name. Asking again must not give him one: only
-- linking sets a name.
create temp table base_hal as
  select (select count(*) from public.audit_log) as audit_rows,
         (select count(*) from public.domain_events) as events;
set local role authenticated;
set local request.jwt.claims to :'hal';
select is((select name from public.complete_sign_up('developer', 'Hal Later')), null,
  'a linked row with no name is not given one: only linking sets a name');
reset role;
select is((select count(*) from public.audit_log), (select audit_rows from base_hal),
  'and that call wrote no audit entry');
select is((select count(*) from public.domain_events), (select events from base_hal),
  'and emitted no event');

-- ---------------------------------------------------------------------------
-- Ana, from the shared fixtures, has a users row already
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims to :'ana';
select is((select id from public.complete_sign_up('client', 'Ana Ignored')), 'usr_0000000000000000000000000A',
  'Ana keeps her id when she signs up as a client');
select is((select name from public.users where id = 'usr_0000000000000000000000000A'), 'Ana',
  'and the name she gave is not stored: Ana is still Ana');
reset role;
select results_eq(
  $$ select account_type::text, source from public.user_account_types
     where user_id = 'usr_0000000000000000000000000A' $$,
  $$ values ('client'::text, 'self_serve'::text) $$,
  'Ana holds exactly one type row'
);
select results_eq(
  $$ select action from public.audit_log where actor_id = 'usr_0000000000000000000000000A' $$,
  $$ values ('user_account_types.insert'::text) $$,
  'her sign-up wrote only the type insert entry, no users.update'
);
select results_eq(
  $$ select type, payload = '{"account_type":"client"}'::jsonb from public.domain_events
     where subject_id = 'usr_0000000000000000000000000A' $$,
  $$ values ('user.signed_up'::text, true) $$,
  'and one user.signed_up event'
);

-- Types can't be written directly.
set local role authenticated;
set local request.jwt.claims to :'ana';
select throws_ok(
  $$ insert into public.user_account_types (user_id, account_type, source)
     values ('usr_0000000000000000000000000A', 'publisher', 'self_serve') $$,
  '42501', null, 'Ana cannot insert into user_account_types'
);
select throws_ok(
  $$ update public.user_account_types set account_type = 'developer'
     where user_id = 'usr_0000000000000000000000000A' $$,
  '42501', null, 'Ana cannot update user_account_types'
);
select throws_ok(
  $$ delete from public.user_account_types where user_id = 'usr_0000000000000000000000000A' $$,
  '42501', null, 'Ana cannot delete from user_account_types'
);

-- People see only their own rows.
reset role;
set local role authenticated;
set local request.jwt.claims to :'ben';
select is((select id from public.complete_sign_up('developer')), 'usr_0000000000000000000000000B',
  'Ben signs up as a developer');
select results_eq(
  $$ select user_id, account_type::text from public.user_account_types $$,
  $$ values ('usr_0000000000000000000000000B'::text, 'developer'::text) $$,
  'Ben sees only his own type row'
);
set local request.jwt.claims to :'ana';
select results_eq(
  $$ select user_id, account_type::text from public.user_account_types $$,
  $$ values ('usr_0000000000000000000000000A'::text, 'client'::text) $$,
  'Ana sees only her own type row'
);
reset role;

-- ---------------------------------------------------------------------------
-- Wes holds publisher; developer can be added, client then conflicts
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims to :'wes';
select is((select id from public.complete_sign_up('developer')), 'usr_00000000000000000000000W01',
  'Wes, a publisher, can also sign up as a developer');
reset role;
select results_eq(
  $$ select account_type::text, source from public.user_account_types
     where user_id = 'usr_00000000000000000000000W01' order by account_type $$,
  $$ values ('developer'::text, 'self_serve'::text), ('publisher'::text, 'invitation'::text) $$,
  'Wes holds both types, publisher still from the invitation'
);
set local role authenticated;
set local request.jwt.claims to :'wes';
select throws_ok($$ select public.complete_sign_up('client') $$,
  '23505', null, 'Wes cannot also be a client: developer and client are exclusive');
reset role;
select is((select count(*) from public.user_account_types where user_id = 'usr_00000000000000000000000W01'),
  2::bigint, 'and the refused call added nothing');

-- ---------------------------------------------------------------------------
-- A type row alone reads no organization data
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims to :'wes';
select results_eq(
  $$ select name from public.organizations $$,
  $$ values ('Pub One'::text) $$,
  'Wes sees only the organization he is a member of'
);
select is_empty(
  $$ select id from public.organizations where id in ('org_0000000000000000000000000A', 'org_0000000000000000000000000B') $$,
  'Wes, a publisher, cannot read Org A or Org B'
);
set local request.jwt.claims to :'eve';
select is_empty($$ select id from public.organizations $$, 'Eve, a developer with no membership, sees no organizations');
set local request.jwt.claims to :'una';
select is_empty($$ select id from public.organizations $$, 'Una, a staff user with no nxgp membership, sees no organizations');
reset role;

-- ---------------------------------------------------------------------------
-- Function privileges: complete_sign_up acts for a signed-in user only
-- ---------------------------------------------------------------------------

select ok(not has_function_privilege('service_role', 'public.complete_sign_up(public.account_type, text)', 'EXECUTE'),
  'service_role has no execute on complete_sign_up');
select ok(not has_function_privilege('anon', 'public.complete_sign_up(public.account_type, text)', 'EXECUTE'),
  'anon has no execute on complete_sign_up');
select ok(has_function_privilege('authenticated', 'public.complete_sign_up(public.account_type, text)', 'EXECUTE'),
  'authenticated can execute complete_sign_up');

-- ---------------------------------------------------------------------------
-- Names: stripped, capped at 200 code points, stripped again, null if empty.
-- Never rejected. Each case signs Eve up from scratch.
-- ---------------------------------------------------------------------------

delete from public.users where auth_user_id = '00000000-0000-4000-8000-00000000000e';

set local role authenticated;
set local request.jwt.claims to :'eve';
select is((select name from public.complete_sign_up('developer', repeat('x', 250))), repeat('x', 200),
  'a 250 character name is stored at 200');
reset role;
delete from public.users where auth_user_id = '00000000-0000-4000-8000-00000000000e';

set local role authenticated;
set local request.jwt.claims to :'eve';
select is((select name from public.complete_sign_up('developer', E' \t\n Eve Name \n\t ')), 'Eve Name',
  'spaces, tabs and newlines around the name are stripped');
reset role;
delete from public.users where auth_user_id = '00000000-0000-4000-8000-00000000000e';

set local role authenticated;
set local request.jwt.claims to :'eve';
select is((select name from public.complete_sign_up('developer', repeat('y', 199) || ' zzzz')), repeat('y', 199),
  '199 characters, a space and more is cut to 199 with no trailing space');
reset role;
delete from public.users where auth_user_id = '00000000-0000-4000-8000-00000000000e';

set local role authenticated;
set local request.jwt.claims to :'eve';
select is((select name from public.complete_sign_up('developer', repeat(chr(233), 250))), repeat(chr(233), 200),
  'the cap counts characters, not bytes');
reset role;
delete from public.users where auth_user_id = '00000000-0000-4000-8000-00000000000e';

set local role authenticated;
set local request.jwt.claims to :'eve';
select is((select name from public.complete_sign_up('developer', E' \t\n ')), null,
  'a whitespace-only name becomes null');
reset role;
delete from public.users where auth_user_id = '00000000-0000-4000-8000-00000000000e';

set local role authenticated;
set local request.jwt.claims to :'eve';
select is((select name from public.complete_sign_up('developer', null)), null,
  'a null name stays null');
reset role;
delete from public.users where auth_user_id = '00000000-0000-4000-8000-00000000000e';

insert into public.users (auth_user_id, email, name) values (null, 'eve@example.test', null);
set local role authenticated;
set local request.jwt.claims to :'eve';
select is((select name from public.complete_sign_up('developer', 'Eve Linked')), 'Eve Linked',
  'linking an unlinked row with no name stores the name given');
reset role;
delete from public.users where auth_user_id = '00000000-0000-4000-8000-00000000000e';

-- ---------------------------------------------------------------------------
-- Rolled back: a failing event insert undoes the whole sign-up
-- ---------------------------------------------------------------------------

create temp table base_failed as
  select (select count(*) from public.audit_log) as audit_rows,
         (select count(*) from public.domain_events) as events,
         (select count(*) from public.users) as people,
         (select count(*) from public.user_account_types) as types;

create function public.tmp_force_failure() returns trigger
language plpgsql
set search_path = ''
as $$ begin raise exception 'forced failure' using errcode = 'P0001'; end $$;
create trigger tmp_fail_event before insert on public.domain_events
  for each row execute function public.tmp_force_failure();

set local role authenticated;
set local request.jwt.claims to :'eve';
select throws_ok(
  $$ select public.complete_sign_up('developer', 'Never Stored') $$,
  'P0001', 'forced failure', 'a failing event insert reaches the caller'
);
reset role;
select is((select count(*) from public.users where auth_user_id = '00000000-0000-4000-8000-00000000000e'),
  0::bigint, 'the sign-up left no users row');
select is((select count(*) from public.user_account_types), (select types from base_failed),
  'and no type row');
select is((select count(*) from public.users), (select people from base_failed),
  'and no other users change');
select is((select count(*) from public.audit_log), (select audit_rows from base_failed),
  'and no audit entry, including the ones the inserts wrote before the failure');
drop trigger tmp_fail_event on public.domain_events;

select * from finish();
rollback;
