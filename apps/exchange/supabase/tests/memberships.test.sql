-- memberships RLS: members read their organization's roster only; no direct
-- writes for anyone, owners included (invitations come with NXGP-21).
begin;
create extension if not exists pgtap with schema extensions;
select plan(11);
\ir _fixtures.psql

set local role authenticated;
set local request.jwt.claims to :'ana';

select results_eq(
  $$ select id from public.memberships order by id $$,
  $$ values ('mem_000000000000000000000000AA'::text), ('mem_000000000000000000000000AC'::text) $$,
  'Ana sees the two Org A memberships'
);
select is_empty(
  $$ select id from public.memberships where org_id = 'org_0000000000000000000000000B' $$,
  'Ana cannot read Org B memberships'
);
select throws_ok(
  $$ insert into public.memberships (org_id, user_id, role)
     values ('org_0000000000000000000000000B', 'usr_0000000000000000000000000A', 'owner') $$,
  '42501', null, 'Ana cannot add herself to Org B'
);
select throws_ok(
  $$ insert into public.memberships (org_id, user_id, role)
     values ('org_0000000000000000000000000A', 'usr_0000000000000000000000000B', 'member') $$,
  '42501', null, 'Ana, as owner, cannot add Ben to Org A directly'
);
select throws_ok(
  $$ update public.memberships set role = 'owner' where id = 'mem_000000000000000000000000AC' $$,
  '42501', null, 'Ana cannot change roles directly'
);
select throws_ok(
  $$ delete from public.memberships where id = 'mem_000000000000000000000000AC' $$,
  '42501', null, 'Ana cannot remove a membership directly'
);

set local request.jwt.claims to :'cy';
select results_eq(
  $$ select id from public.memberships order by id $$,
  $$ values ('mem_000000000000000000000000AA'::text), ('mem_000000000000000000000000AC'::text) $$,
  'Cy sees the Org A roster'
);
select throws_ok(
  $$ update public.memberships set role = 'owner' where id = 'mem_000000000000000000000000AC' $$,
  '42501', null, 'Cy cannot promote himself'
);

set local request.jwt.claims to :'ben';
select results_eq(
  $$ select id from public.memberships $$,
  $$ values ('mem_000000000000000000000000BB'::text) $$,
  'Ben sees only his Org B membership'
);

set local request.jwt.claims to :'dee';
select is_empty($$ select id from public.memberships $$, 'Dee sees no memberships');

reset role;
set local role anon;
select throws_ok($$ select id from public.memberships $$, '42501', null, 'anon cannot read memberships');

select * from finish();
rollback;
