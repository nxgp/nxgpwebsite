-- organizations RLS: members read their own organizations only; owners rename;
-- nobody inserts or deletes directly.
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);
\ir _fixtures.psql

-- Ana: owner of Org A
set local role authenticated;
set local request.jwt.claims to :'ana';

select results_eq(
  $$ select id from public.organizations order by id $$,
  $$ values ('org_0000000000000000000000000A'::text) $$,
  'Ana sees only Org A'
);
select is_empty(
  $$ select id from public.organizations where id = 'org_0000000000000000000000000B' $$,
  'Ana cannot read Org B by id'
);
select is_empty(
  $$ update public.organizations set name = 'Taken' where id = 'org_0000000000000000000000000B' returning id $$,
  'Ana cannot rename Org B'
);
select results_eq(
  $$ update public.organizations set name = 'Org A Renamed' where id = 'org_0000000000000000000000000A' returning name $$,
  $$ values ('Org A Renamed'::text) $$,
  'Ana, as owner, can rename Org A'
);
select throws_ok(
  $$ update public.organizations set name = '  Padded  ' where id = 'org_0000000000000000000000000A' $$,
  '23514', null, 'Ana cannot rename Org A to a padded name'
);
select throws_ok(
  $$ update public.organizations set name = E'\tX' where id = 'org_0000000000000000000000000A' $$,
  '23514', null, 'Ana cannot rename Org A to a name with a leading tab'
);
select throws_ok(
  $$ update public.organizations set name = E'X\n' where id = 'org_0000000000000000000000000A' $$,
  '23514', null, 'Ana cannot rename Org A to a name with a trailing newline'
);
select throws_ok(
  format('update public.organizations set name = %L where id = %L', repeat(' ', 5000) || 'x', 'org_0000000000000000000000000A'),
  '23514', null, 'Ana cannot rename Org A to a name padded to thousands of characters'
);
select throws_ok(
  format('update public.organizations set name = %L where id = %L', repeat('x', 201), 'org_0000000000000000000000000A'),
  '23514', null, 'Ana cannot rename Org A to a name over 200 characters'
);
select throws_ok(
  $$ update public.organizations set kind = 'nxgp' where id = 'org_0000000000000000000000000A' $$,
  '42501', null, 'Ana cannot change the kind of Org A'
);
select throws_ok(
  $$ insert into public.organizations (kind, name) values ('buyer', 'Direct') $$,
  '42501', null, 'Ana cannot insert an organization directly'
);
select throws_ok(
  $$ delete from public.organizations where id = 'org_0000000000000000000000000A' $$,
  '42501', null, 'Ana cannot delete an organization'
);

-- Cy: member (not owner) of Org A
set local request.jwt.claims to :'cy';
select results_eq(
  $$ select id from public.organizations $$,
  $$ values ('org_0000000000000000000000000A'::text) $$,
  'Cy sees Org A'
);
select is_empty(
  $$ update public.organizations set name = 'Cy was here' where id = 'org_0000000000000000000000000A' returning id $$,
  'Cy, a member, cannot rename Org A'
);

-- Ben: owner of Org B
set local request.jwt.claims to :'ben';
select results_eq(
  $$ select id from public.organizations $$,
  $$ values ('org_0000000000000000000000000B'::text) $$,
  'Ben sees only Org B'
);

-- Dee: signed in, not linked to an Exchange user
set local request.jwt.claims to :'dee';
select is_empty($$ select id from public.organizations $$, 'Dee sees no organizations');

-- anon
reset role;
set local role anon;
select throws_ok($$ select id from public.organizations $$, '42501', null, 'anon cannot read organizations');

-- Nothing leaked through: check as the owner role.
reset role;
select is(
  (select name from public.organizations where id = 'org_0000000000000000000000000B'),
  'Org B', 'Org B still has its name'
);
select is(
  (select name from public.organizations where id = 'org_0000000000000000000000000A'),
  'Org A Renamed', 'Org A has only the owner''s rename'
);

select * from finish();
rollback;
