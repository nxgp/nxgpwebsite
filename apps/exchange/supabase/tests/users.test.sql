-- users RLS: see yourself and people who share an organization with you;
-- change only your own name.
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);
\ir _fixtures.psql

set local role authenticated;
set local request.jwt.claims to :'ana';

select results_eq(
  $$ select id from public.users order by id $$,
  $$ values ('usr_0000000000000000000000000A'::text), ('usr_0000000000000000000000000C'::text) $$,
  'Ana sees herself and Cy (Org A), not Ben'
);
select is(app.current_user_id(), 'usr_0000000000000000000000000A', 'current_user_id resolves Ana from the JWT');
select results_eq(
  $$ update public.users set name = 'Ana K' where id = 'usr_0000000000000000000000000A' returning name $$,
  $$ values ('Ana K'::text) $$,
  'Ana can change her own name'
);
select throws_ok(
  $$ update public.users set name = '  Ana  ' where id = 'usr_0000000000000000000000000A' $$,
  '23514', null, 'Ana cannot set a padded name'
);
select throws_ok(
  $$ update public.users set name = E'\nAna' where id = 'usr_0000000000000000000000000A' $$,
  '23514', null, 'Ana cannot set a name with a leading newline'
);
select throws_ok(
  $$ update public.users set name = E'Ana\t' where id = 'usr_0000000000000000000000000A' $$,
  '23514', null, 'Ana cannot set a name with a trailing tab'
);
select throws_ok(
  format('update public.users set name = %L where id = %L', repeat(' ', 5000) || 'x', 'usr_0000000000000000000000000A'),
  '23514', null, 'Ana cannot set a name padded to thousands of characters'
);
select throws_ok(
  format('update public.users set name = %L where id = %L', repeat('x', 201), 'usr_0000000000000000000000000A'),
  '23514', null, 'Ana cannot set a name over 200 characters'
);
select is_empty(
  $$ update public.users set name = 'Not Ben' where id = 'usr_0000000000000000000000000B' returning id $$,
  'Ana cannot rename Ben'
);
select is_empty(
  $$ update public.users set name = 'Not Cy' where id = 'usr_0000000000000000000000000C' returning id $$,
  'Ana cannot rename Cy, even in the same organization'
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

reset role;
set local role anon;
select throws_ok($$ select id from public.users $$, '42501', null, 'anon cannot read users');

reset role;
select results_eq(
  $$ select name from public.users order by id $$,
  $$ values ('Ana K'::text), ('Ben'::text), ('Cy'::text) $$,
  'only Ana''s own rename was applied'
);

select * from finish();
rollback;
