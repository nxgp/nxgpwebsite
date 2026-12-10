-- public.create_organization(): the caller becomes the owner; only buyer
-- organizations are self-serve; unlinked and anonymous callers are refused.
-- (The org and membership inserts share the function's transaction; the
-- checks at the end only show refused calls leave no rows.)
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);
\ir _fixtures.psql

set local role authenticated;
set local request.jwt.claims to :'ben';

create temp table created as
  select * from public.create_organization('Ben Studio Two');
grant select on created to authenticated;

select matches((select id from created), '^org_[0-9A-HJKMNP-TV-Z]{26}$', 'returns the new org with an org_ id');
select is((select kind::text from created), 'buyer', 'kind defaults to buyer');
select results_eq(
  $$ select name from public.organizations order by name $$,
  $$ values ('Ben Studio Two'::text), ('Org B'::text) $$,
  'Ben now sees both his organizations'
);
select results_eq(
  $$ select m.role::text from public.memberships m join created c on c.id = m.org_id
     where m.user_id = 'usr_0000000000000000000000000B' $$,
  $$ values ('owner'::text) $$,
  'Ben is the owner of the new organization'
);

select throws_ok(
  $$ select public.create_organization('Pub', 'publisher') $$,
  '42501', null, 'publisher organizations are not self-serve yet'
);
select throws_ok(
  $$ select public.create_organization('Studio', 'studio') $$,
  '42501', null, 'studio organizations are not self-serve yet'
);
select throws_ok(
  $$ select public.create_organization('Staff', 'nxgp') $$,
  '42501', null, 'NXGP staff organizations are not self-serve'
);
select throws_ok(
  $$ select public.create_organization('No kind', null) $$,
  '42501', null, 'a null kind is refused'
);
select throws_ok(
  $$ select public.create_organization('   ') $$,
  '23514', null, 'a blank name is refused'
);
select is(
  (select name from public.create_organization('  Acme  ')),
  'Acme', 'surrounding spaces are trimmed before the name is stored'
);
select is(
  (select name from public.create_organization(E'\tAcme\n')),
  'Acme', 'surrounding tabs and newlines are trimmed before the name is stored'
);
select throws_ok(
  $$ select public.create_organization(E'\t\n') $$,
  '23514', null, 'a whitespace-only name (tab and newline) is refused'
);
select throws_ok(
  format('select public.create_organization(%L)', repeat('x', 201)),
  '23514', null, 'a name of 201 characters is refused'
);
select is(
  (select length(name) from public.create_organization('  ' || repeat('x', 200) || '  ')),
  200, 'a 200 character name padded with spaces is trimmed first, then accepted'
);

set local request.jwt.claims to :'ana';
select is_empty(
  $$ select o.id from public.organizations o join created c on c.id = o.id $$,
  'Ana cannot see Ben''s new organization'
);

set local request.jwt.claims to :'dee';
select throws_ok(
  $$ select public.create_organization('Dee Co') $$,
  '28000', null, 'an Auth account with no Exchange user is refused as not signed in'
);

reset role;
set local role anon;
select throws_ok(
  $$ select public.create_organization('Anon Co') $$,
  '42501', null, 'anon cannot call create_organization'
);

-- Refused calls left nothing behind.
reset role;
select is(
  (select count(*) from public.organizations
   where name not in ('Org A', 'Org B', 'Ben Studio Two', 'Acme') and length(name) <> 200),
  0::bigint, 'refused calls created no organizations'
);
select is(
  (select count(*) from public.memberships),
  7::bigint, 'only the owner memberships of the accepted calls were added'
);

select * from finish();
rollback;
