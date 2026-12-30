-- The account-type helpers: app.current_aal(), app.has_account_type() and
-- app.is_staff(). Staff needs all four: the staff type, membership of an nxgp
-- organization, MFA verified (aal2), and no OAuth identity on the Auth account.
begin;
create extension if not exists pgtap with schema extensions;
select plan(28);
\ir _fixtures.psql
\ir _fixtures_accounts.psql

-- ---------------------------------------------------------------------------
-- current_aal
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims to :'sam';
select is(app.current_aal(), 'aal1', 'without an aal claim the level is aal1');
set local request.jwt.claims to :'sam_aal2';
select is(app.current_aal(), 'aal2', 'with the aal2 claim the level is aal2');
set local request.jwt.claims to '';
select is(app.current_aal(), 'aal1', 'with no claims at all the level is aal1');

-- ---------------------------------------------------------------------------
-- has_account_type
-- ---------------------------------------------------------------------------

set local request.jwt.claims to :'sam';
select is(app.has_account_type('staff'), true, 'Sam holds staff');
select is(app.has_account_type('developer'), false, 'Sam does not hold developer');
set local request.jwt.claims to :'una';
select is(app.has_account_type('staff'), true, 'Una holds staff (the type alone, no membership)');
set local request.jwt.claims to :'wes';
select is(app.has_account_type('publisher'), true, 'Wes holds publisher');
set local request.jwt.claims to :'vic';
select is(app.has_account_type('developer'), true, 'Vic holds developer');
select is(app.has_account_type('staff'), false, 'Vic does not hold staff');
set local request.jwt.claims to :'dee_aal2';
select is(app.has_account_type('staff'), false, 'Dee, signed in but not linked, holds nothing');
set local request.jwt.claims to :'eve';
select is(app.has_account_type('developer'), false, 'Eve, with no users row, holds nothing');

-- ---------------------------------------------------------------------------
-- is_staff
-- ---------------------------------------------------------------------------

set local request.jwt.claims to :'sam';
select is(app.is_staff(), false, 'Sam without MFA (aal1) is not staff');
set local request.jwt.claims to :'sam_aal2';
select is(app.is_staff(), true, 'Sam with MFA (aal2) is staff');
set local request.jwt.claims to :'tom_aal2';
select is(app.is_staff(), false, 'Tom, who has a google identity, is not staff');
set local request.jwt.claims to :'una_aal2';
select is(app.is_staff(), false, 'Una, staff type but no nxgp membership, is not staff');
set local request.jwt.claims to :'vic_aal2';
select is(app.is_staff(), false, 'Vic, an nxgp member without the staff type, is not staff');
set local request.jwt.claims to :'ana_aal2';
select is(app.is_staff(), false, 'Ana, an ordinary user, is not staff');
set local request.jwt.claims to :'dee_aal2';
select is(app.is_staff(), false, 'Dee, not linked, is not staff');

-- Each of the four conditions can take staff away on its own. Sam is staff at
-- aal2 above; now change one thing at a time.
reset role;
insert into auth.identities (provider_id, user_id, identity_data, provider) values
  ('gg-sam', '00000000-0000-4000-8000-00000000001b', '{"sub":"gg-sam","email":"sam@example.test"}', 'google');
set local role authenticated;
set local request.jwt.claims to :'sam_aal2';
select is(app.is_staff(), false, 'linking a google identity to Sam switches staff off');
reset role;
delete from auth.identities where provider_id = 'gg-sam';
set local role authenticated;
set local request.jwt.claims to :'sam_aal2';
select is(app.is_staff(), true, 'and removing it switches staff back on');
reset role;
delete from public.memberships where user_id = 'usr_00000000000000000000000S01';
set local role authenticated;
set local request.jwt.claims to :'sam_aal2';
select is(app.is_staff(), false, 'removing Sam''s nxgp membership switches staff off');
reset role;
insert into public.memberships (org_id, user_id, role) values
  ('org_0000000000000000000000000A', 'usr_00000000000000000000000N01', 'member');
set local role authenticated;
set local request.jwt.claims to :'una_aal2';
select is(app.is_staff(), false, 'Una, a member of a buyer organization only, is not staff');
reset role;

-- ---------------------------------------------------------------------------
-- Who can call them
-- ---------------------------------------------------------------------------

select ok(not has_function_privilege('anon', 'app.current_aal()', 'EXECUTE'), 'anon cannot execute current_aal');
select ok(not has_function_privilege('anon', 'app.has_account_type(public.account_type)', 'EXECUTE'), 'anon cannot execute has_account_type');
select ok(not has_function_privilege('anon', 'app.is_staff()', 'EXECUTE'), 'anon cannot execute is_staff');
select ok(
  has_function_privilege('authenticated', 'app.current_aal()', 'EXECUTE')
  and has_function_privilege('authenticated', 'app.has_account_type(public.account_type)', 'EXECUTE')
  and has_function_privilege('authenticated', 'app.is_staff()', 'EXECUTE'),
  'authenticated can execute all three'
);
select ok(
  has_function_privilege('service_role', 'app.current_aal()', 'EXECUTE')
  and has_function_privilege('service_role', 'app.has_account_type(public.account_type)', 'EXECUTE')
  and has_function_privilege('service_role', 'app.is_staff()', 'EXECUTE'),
  'service_role can execute all three'
);
set local role anon;
select throws_ok($$ select app.is_staff() $$, '42501', null, 'anon calling is_staff is refused');
reset role;

select * from finish();
rollback;
