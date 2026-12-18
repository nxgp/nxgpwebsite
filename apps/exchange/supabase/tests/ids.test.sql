-- Prefixed ULID ids: format, uniqueness, time order, table defaults and the
-- per-table format check.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

select matches(app.new_id('usr'), '^usr_[0-9A-HJKMNP-TV-Z]{26}$', 'new_id gives prefix + 26 Crockford chars');
select is(length(app.ulid()), 26, 'ulid is 26 characters');
select is(
  (select count(distinct app.new_id('x')) from generate_series(1, 10000)),
  10000::bigint,
  '10,000 ids are all unique'
);

-- Ids made a few milliseconds apart sort in creation order.
create temp table t_ids (n int, id text);
insert into t_ids values (1, app.ulid());
select pg_sleep(0.005);
insert into t_ids values (2, app.ulid());
select ok(
  (select id from t_ids where n = 1) collate "C" < (select id from t_ids where n = 2) collate "C",
  'a later id sorts after an earlier one'
);

-- Each table's default id uses its own prefix.
insert into public.users (email) values ('default-id@example.test');
select matches(
  (select id from public.users where email = 'default-id@example.test'),
  '^usr_[0-9A-HJKMNP-TV-Z]{26}$',
  'users default id is usr_'
);
insert into public.organizations (kind, name) values ('buyer', 'Default Id Org');
select matches(
  (select id from public.organizations where name = 'Default Id Org'),
  '^org_[0-9A-HJKMNP-TV-Z]{26}$',
  'organizations default id is org_'
);
insert into public.memberships (org_id, user_id, role)
select o.id, u.id, 'owner'
from public.organizations o, public.users u
where o.name = 'Default Id Org' and u.email = 'default-id@example.test';
select matches(
  (select m.id from public.memberships m join public.users u on u.id = m.user_id
   where u.email = 'default-id@example.test'),
  '^mem_[0-9A-HJKMNP-TV-Z]{26}$',
  'memberships default id is mem_'
);

-- The format check rejects another table's prefix and malformed ids.
select throws_ok(
  $$ insert into public.users (id, email) values ('org_0000000000000000000000000Z', 'x@example.test') $$,
  '23514', null, 'users rejects an org_ id'
);
select throws_ok(
  $$ insert into public.organizations (id, kind, name) values ('org_0000000000000000000000000U', 'buyer', 'x') $$,
  '23514', null, 'organizations rejects U, which is not Crockford base32'
);
select throws_ok(
  $$ insert into public.organizations (id, kind, name) values ('org_123', 'buyer', 'x') $$,
  '23514', null, 'organizations rejects a short id'
);

select * from finish();
rollback;
