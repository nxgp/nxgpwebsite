-- users RLS: see yourself and people who share an organization with you;
-- change only your own name, through public.update_my_name().
begin;
create extension if not exists pgtap with schema extensions;
select plan(28);
\ir _fixtures.psql

set local role authenticated;
set local request.jwt.claims to :'ana';

select results_eq(
  $$ select id from public.users order by id $$,
  $$ values ('usr_0000000000000000000000000A'::text), ('usr_0000000000000000000000000C'::text) $$,
  'Ana sees herself and Cy (Org A), not Ben'
);
select is(app.current_user_id(), 'usr_0000000000000000000000000A', 'current_user_id resolves Ana from the JWT');
select is(
  (select name from public.update_my_name('Ana K')),
  'Ana K', 'Ana can change her own name'
);
select is(
  (select name from public.update_my_name('  Ana  ')),
  'Ana', 'surrounding spaces are trimmed before the name is stored'
);
select is(
  (select name from public.update_my_name(E'\nAna L')),
  'Ana L', 'a leading newline is trimmed'
);
select is(
  (select name from public.update_my_name(E'Ana M\t')),
  'Ana M', 'a trailing tab is trimmed'
);
select is(
  (select name from public.update_my_name(repeat(' ', 5000) || 'x')),
  'x', 'a name padded with thousands of spaces is trimmed to what is left'
);
select is(
  (select length(name) from public.update_my_name('  ' || repeat('y', 200) || '  ')),
  200, 'a 200 character name padded with spaces is trimmed first, then accepted'
);
select throws_ok(
  format('select public.update_my_name(%L)', repeat('x', 201)),
  '23514', null, 'a name over 200 characters is refused'
);
select is(
  (select name from public.update_my_name('   ')),
  null, 'a blank name is stored as no name'
);
select is(
  (select name from public.update_my_name(E'\t\n')),
  null, 'a tab and newline name is stored as no name'
);
select is(
  (select name from public.update_my_name('Ana Final')),
  'Ana Final', 'Ana can set a name again after clearing it'
);
select is(
  (select id from public.update_my_name('Ana Final')),
  'usr_0000000000000000000000000A', 'update_my_name returns the caller''s row'
);

-- It only ever changes the caller's own row.
select is_empty(
  $$ select id from public.users where name = 'Ana Final' and id <> 'usr_0000000000000000000000000A' $$,
  'no other user got Ana''s name'
);

-- No direct writes at all.
select throws_ok(
  $$ update public.users set name = 'Direct' where id = 'usr_0000000000000000000000000A' $$,
  '42501', null, 'Ana cannot change her name with a direct update'
);
select throws_ok(
  $$ update public.users set name = 'Direct' where false $$,
  '42501', null, 'a direct update of the name is refused even when it matches no rows'
);
select throws_ok(
  $$ update public.users set name = 'Not Ben' where id = 'usr_0000000000000000000000000B' $$,
  '42501', null, 'Ana cannot rename Ben with a direct update'
);
select throws_ok(
  $$ update public.users set email = 'ana2@example.test' where id = 'usr_0000000000000000000000000A' $$,
  '42501', null, 'Ana cannot change her email directly'
);
select throws_ok(
  $$ update public.users set auth_user_id = '00000000-0000-4000-8000-00000000000b' where id = 'usr_0000000000000000000000000A' $$,
  '42501', null, 'Ana cannot relink her Auth account'
);
select throws_ok(
  $$ insert into public.users (email) values ('new@example.test') $$,
  '42501', null, 'Ana cannot insert users'
);
select throws_ok(
  $$ delete from public.users where id = 'usr_0000000000000000000000000A' $$,
  '42501', null, 'Ana cannot delete users'
);

set local request.jwt.claims to :'ben';
select results_eq(
  $$ select id from public.users $$,
  $$ values ('usr_0000000000000000000000000B'::text) $$,
  'Ben sees only himself'
);

set local request.jwt.claims to :'dee';
select is_empty($$ select id from public.users $$, 'Dee sees no users');
select is(app.current_user_id(), null, 'current_user_id is null for an unlinked Auth account');
select throws_ok(
  $$ select public.update_my_name('Dee') $$,
  '28000', null, 'an Auth account with no Exchange user is refused as not signed in'
);

reset role;
set local role anon;
select throws_ok($$ select id from public.users $$, '42501', null, 'anon cannot read users');
select throws_ok($$ select public.update_my_name('Anon') $$, '42501', null, 'anon cannot call update_my_name');

reset role;
select results_eq(
  $$ select name from public.users order by id $$,
  $$ values ('Ana Final'::text), ('Ben'::text), ('Cy'::text) $$,
  'only Ana''s own renames were applied'
);

select * from finish();
rollback;
