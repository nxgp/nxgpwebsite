-- organizations RLS: members read their own organizations only; owners rename
-- through public.rename_organization(); nobody writes the table directly.
begin;
create extension if not exists pgtap with schema extensions;
select plan(32);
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
select throws_ok(
  $$ select public.rename_organization('org_0000000000000000000000000B', 'Taken') $$,
  '42501', null, 'Ana cannot rename Org B'
);
select throws_ok(
  $$ select public.rename_organization('org_00000000000000000000000000', 'Nothing') $$,
  '42501', null, 'renaming an organization that does not exist gives the same answer as one she does not own'
);
select is(
  (select name from public.rename_organization('org_0000000000000000000000000A', 'Org A Renamed')),
  'Org A Renamed', 'Ana, as owner, can rename Org A'
);
select is(
  (select name from public.rename_organization('org_0000000000000000000000000A', '  Padded  ')),
  'Padded', 'surrounding spaces are trimmed before the new name is stored'
);
select is(
  (select name from public.rename_organization('org_0000000000000000000000000A', E'\tTabbed')),
  'Tabbed', 'a leading tab is trimmed'
);
select is(
  (select name from public.rename_organization('org_0000000000000000000000000A', E'Lined\n')),
  'Lined', 'a trailing newline is trimmed'
);
select is(
  (select name from public.rename_organization('org_0000000000000000000000000A', repeat(' ', 5000) || 'x')),
  'x', 'a name padded with thousands of spaces is trimmed to what is left'
);
select is(
  (select length(name) from public.rename_organization('org_0000000000000000000000000A', '  ' || repeat('y', 200) || '  ')),
  200, 'a 200 character name padded with spaces is trimmed first, then accepted'
);
select throws_ok(
  $$ select public.rename_organization('org_0000000000000000000000000A', '   ') $$,
  '23514', null, 'a blank name is refused'
);
select throws_ok(
  $$ select public.rename_organization('org_0000000000000000000000000A', E'\t\n') $$,
  '23514', null, 'a whitespace-only name (tab and newline) is refused'
);
select throws_ok(
  format('select public.rename_organization(%L, %L)', 'org_0000000000000000000000000A', repeat('x', 201)),
  '23514', null, 'a name over 200 characters is refused'
);
select is(
  (select name from public.rename_organization('org_0000000000000000000000000A', 'Org A Final')),
  'Org A Final', 'after refused renames Ana can still rename Org A'
);

-- No direct writes at all.
select throws_ok(
  $$ update public.organizations set name = 'Direct' where id = 'org_0000000000000000000000000A' $$,
  '42501', null, 'Ana cannot rename Org A with a direct update'
);
select throws_ok(
  $$ update public.organizations set name = 'Direct' where false $$,
  '42501', null, 'a direct update of the name is refused even when it matches no rows'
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
select throws_ok(
  $$ select public.rename_organization('org_0000000000000000000000000A', 'Cy was here') $$,
  '42501', null, 'Cy, a member, cannot rename Org A'
);
select throws_ok(
  $$ update public.organizations set name = 'Cy was here' where id = 'org_0000000000000000000000000A' $$,
  '42501', null, 'Cy cannot rename Org A with a direct update either'
);

-- Ben: owner of Org B
set local request.jwt.claims to :'ben';
select results_eq(
  $$ select id from public.organizations $$,
  $$ values ('org_0000000000000000000000000B'::text) $$,
  'Ben sees only Org B'
);
select throws_ok(
  $$ select public.rename_organization('org_0000000000000000000000000A', 'Ben was here') $$,
  '42501', null, 'Ben, an owner of another organization, cannot rename Org A'
);

-- Dee: signed in, not linked to an Exchange user
set local request.jwt.claims to :'dee';
select is_empty($$ select id from public.organizations $$, 'Dee sees no organizations');
select throws_ok(
  $$ select public.rename_organization('org_0000000000000000000000000A', 'Dee was here') $$,
  '28000', null, 'an Auth account with no Exchange user is refused as not signed in'
);

-- anon
reset role;
set local role anon;
select throws_ok($$ select id from public.organizations $$, '42501', null, 'anon cannot read organizations');
select throws_ok(
  $$ select public.rename_organization('org_0000000000000000000000000A', 'Anon was here') $$,
  '42501', null, 'anon cannot call rename_organization'
);

-- Nothing leaked through: check as the owner role.
reset role;
select is(
  (select name from public.organizations where id = 'org_0000000000000000000000000B'),
  'Org B', 'Org B still has its name'
);
select is(
  (select name from public.organizations where id = 'org_0000000000000000000000000A'),
  'Org A Final', 'Org A has only the owner''s renames'
);
select is(
  (select count(*) from public.domain_events
   where type = 'organization.renamed' and org_id = 'org_0000000000000000000000000B'),
  0::bigint, 'refused renames of Org B emitted no event'
);
select is(
  (select count(*) from public.domain_events
   where type = 'organization.renamed' and org_id = 'org_0000000000000000000000000A'),
  7::bigint, 'each accepted rename of Org A emitted one event'
);

select * from finish();
rollback;
