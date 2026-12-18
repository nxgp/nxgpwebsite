-- domain_events (the outbox): users never touch it, the relay (service_role)
-- can only move the relay columns, and an event never changes once written.
begin;
create extension if not exists pgtap with schema extensions;
select plan(45);
\ir _fixtures.psql

-- Fixture events: written the way a service function would, as postgres.
create temp table made as
  select app.emit_event('test.happened', 'thing', 'thing_1', '{"a":1}', 'org_0000000000000000000000000A') as id;
grant select on made to service_role;
select matches((select id from made), '^evt_[0-9A-HJKMNP-TV-Z]{26}$', 'emit_event returns an evt_ id');
select results_eq(
  $$ select type, version, org_id, subject_type, subject_id, payload::text, actor_type, actor_id,
            status::text, attempts, published_at is null, last_error is null,
            tx_id = pg_current_xact_id()::text::bigint
     from public.domain_events where id = (select id from made) $$,
  $$ values ('test.happened'::text, 1::smallint, 'org_0000000000000000000000000A'::text, 'thing'::text, 'thing_1'::text,
             '{"a": 1}'::text, 'system'::text, 'postgres'::text, 'pending'::text, 0, true, true, true) $$,
  'an emitted event is pending, version 1, carries its payload, actor and transaction id'
);
create temp table made_empty as
  select app.emit_event('test.empty', 'thing', 'thing_2', null) as id;
select is(
  (select payload::text from public.domain_events where id = (select id from made_empty)),
  '{}', 'a null payload is stored as an empty object'
);
select set_config('app.job', 'some-job', true);
create temp table made_job as
  select app.emit_event('test.job', 'thing', 'thing_3') as id;
select set_config('app.job', '', true);
select is(
  (select actor_id from public.domain_events where id = (select id from made_job)),
  'some-job', 'an event emitted with a named job records that job as the actor'
);

-- Nobody but the relay can reach it.
select ok(not has_function_privilege('authenticated', 'app.emit_event(text, text, text, jsonb, text)', 'EXECUTE'), 'authenticated cannot execute app.emit_event');
select ok(not has_function_privilege('anon', 'app.emit_event(text, text, text, jsonb, text)', 'EXECUTE'), 'anon cannot execute app.emit_event');
select ok(not has_function_privilege('service_role', 'app.emit_event(text, text, text, jsonb, text)', 'EXECUTE'), 'service_role cannot execute app.emit_event');

-- authenticated
set local role authenticated;
set local request.jwt.claims to :'ana';
select throws_ok($$ select id from public.domain_events $$, '42501', null, 'authenticated cannot read events');
select throws_ok(
  $$ insert into public.domain_events (type, subject_type, subject_id, actor_type, actor_id)
     values ('fake.event', 'thing', 'x', 'system', 'forger') $$,
  '42501', null, 'authenticated cannot insert events'
);
select throws_ok($$ update public.domain_events set status = 'published' $$, '42501', null, 'authenticated cannot update events');
select throws_ok($$ delete from public.domain_events $$, '42501', null, 'authenticated cannot delete events');
select throws_ok($$ truncate public.domain_events $$, '42501', null, 'authenticated cannot truncate events');
select throws_ok(
  $$ select app.emit_event('fake.event', 'thing', 'x') $$,
  '42501', null, 'authenticated cannot call emit_event to forge an event'
);
reset role;

-- anon
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select throws_ok($$ select id from public.domain_events $$, '42501', null, 'anon cannot read events');
select throws_ok(
  $$ insert into public.domain_events (type, subject_type, subject_id, actor_type, actor_id)
     values ('fake.event', 'thing', 'x', 'system', 'forger') $$,
  '42501', null, 'anon cannot insert events'
);
select throws_ok($$ update public.domain_events set status = 'published' $$, '42501', null, 'anon cannot update events');
select throws_ok($$ delete from public.domain_events $$, '42501', null, 'anon cannot delete events');
reset role;

-- service_role: the relay
set local role service_role;
set local request.jwt.claims to '{"role":"service_role"}';
select is(
  (select count(*) from public.domain_events where id = (select id from made)),
  1::bigint, 'service_role can read events'
);
select lives_ok(
  $$ update public.domain_events
     set status = 'processing', attempts = 1, last_attempt_at = now(), available_at = now() + interval '1 minute',
         last_error = 'try again'
     where id = (select id from made) $$,
  'service_role can move the relay columns'
);
select lives_ok(
  $$ update public.domain_events set status = 'published', published_at = now() where id = (select id from made) $$,
  'service_role can mark an event published'
);
select throws_ok(
  $$ update public.domain_events set type = 'other.type' $$,
  '42501', null, 'service_role cannot change an event''s type'
);
select throws_ok(
  $$ update public.domain_events set payload = '{"a":2}' $$,
  '42501', null, 'service_role cannot change an event''s payload'
);
select throws_ok(
  $$ update public.domain_events set actor_id = 'someone' $$,
  '42501', null, 'service_role cannot change an event''s actor'
);
select throws_ok(
  $$ insert into public.domain_events (type, subject_type, subject_id, actor_type, actor_id)
     values ('fake.event', 'thing', 'x', 'system', 'forger') $$,
  '42501', null, 'service_role cannot insert events directly'
);
select throws_ok($$ delete from public.domain_events $$, '42501', null, 'service_role cannot delete events');
select throws_ok($$ truncate public.domain_events $$, '42501', null, 'service_role cannot truncate events');
reset role;

-- postgres: the owner is held to the same immutability
select throws_ok(
  $$ update public.domain_events set payload = '{"a":2}' where id = (select id from made) $$,
  '42501', 'domain events are immutable; only relay columns can change',
  'even the owner cannot change a payload'
);
select throws_ok(
  $$ update public.domain_events set type = 'other.type' where id = (select id from made) $$,
  '42501', 'domain events are immutable; only relay columns can change',
  'even the owner cannot change a type'
);
select throws_ok(
  $$ update public.domain_events set tx_id = 1 where id = (select id from made) $$,
  '42501', 'domain events are immutable; only relay columns can change',
  'even the owner cannot change the transaction id'
);
select throws_ok(
  $$ update public.domain_events set org_id = 'org_0000000000000000000000000B' where id = (select id from made) $$,
  '42501', 'domain events are immutable; only relay columns can change',
  'even the owner cannot move an event to another organization'
);
select lives_ok(
  $$ update public.domain_events set status = 'dead', published_at = null, last_error = 'gave up' where id = (select id from made) $$,
  'the owner can still move relay columns'
);
select results_eq(
  $$ select payload::text, type from public.domain_events where id = (select id from made) $$,
  $$ values ('{"a": 1}'::text, 'test.happened'::text) $$,
  'the refused changes left the event as it was written'
);

-- Shape checks
select throws_ok(
  $$ insert into public.domain_events (type, subject_type, subject_id, actor_type, actor_id)
     values ('NoDots', 'thing', 'x', 'system', 'job') $$,
  '23514', null, 'an event type must be dotted lowercase words'
);
select throws_ok(
  $$ insert into public.domain_events (type, subject_type, subject_id, actor_type, actor_id)
     values ('ok.type', 'Not A Type', 'x', 'system', 'job') $$,
  '23514', null, 'a subject type must be a lowercase identifier'
);
select throws_ok(
  $$ insert into public.domain_events (type, subject_type, subject_id, actor_type, actor_id)
     values ('ok.type', 'thing', '', 'system', 'job') $$,
  '23514', null, 'a subject id cannot be empty'
);
select throws_ok(
  $$ insert into public.domain_events (type, org_id, subject_type, subject_id, actor_type, actor_id)
     values ('ok.type', 'org_short', 'thing', 'x', 'system', 'job') $$,
  '23514', null, 'org_id must be an org_ id'
);
select throws_ok(
  $$ insert into public.domain_events (type, subject_type, subject_id, payload, actor_type, actor_id)
     values ('ok.type', 'thing', 'x', '[]', 'system', 'job') $$,
  '23514', null, 'a payload must be a JSON object'
);
select throws_ok(
  $$ insert into public.domain_events (type, version, subject_type, subject_id, actor_type, actor_id)
     values ('ok.type', 0, 'thing', 'x', 'system', 'job') $$,
  '23514', null, 'a version must be at least 1'
);
select throws_ok(
  $$ insert into public.domain_events (type, subject_type, subject_id, actor_type, actor_id)
     values ('ok.type', 'thing', 'x', 'user', 'not-a-user-id') $$,
  '23514', null, 'a user actor must have a usr_ id'
);
select throws_ok(
  $$ insert into public.domain_events (type, subject_type, subject_id, actor_type, actor_id)
     values ('ok.type', 'thing', 'x', 'system', 'Has Spaces') $$,
  '23514', null, 'a system actor must be a job-style name'
);
select throws_ok(
  $$ insert into public.domain_events (id, type, subject_type, subject_id, actor_type, actor_id)
     values ('evt_short', 'ok.type', 'thing', 'x', 'system', 'job') $$,
  '23514', null, 'an event id must be an evt_ ULID'
);
select throws_ok(
  $$ insert into public.domain_events (type, subject_type, subject_id, actor_type, actor_id, attempts)
     values ('ok.type', 'thing', 'x', 'system', 'job', -1) $$,
  '23514', null, 'attempts cannot be negative'
);
select throws_ok(
  format($f$ insert into public.domain_events (type, subject_type, subject_id, actor_type, actor_id, last_error)
             values ('ok.type', 'thing', 'x', 'system', 'job', %L) $f$, repeat('e', 2001)),
  '23514', null, 'last_error is capped at 2000 characters'
);
select throws_ok(
  $$ insert into public.domain_events (type, subject_type, subject_id, actor_type, actor_id, status)
     values ('ok.type', 'thing', 'x', 'system', 'job', 'published') $$,
  '23514', null, 'a published event must have a published_at'
);
select throws_ok(
  $$ insert into public.domain_events (type, subject_type, subject_id, actor_type, actor_id, published_at)
     values ('ok.type', 'thing', 'x', 'system', 'job', now()) $$,
  '23514', null, 'a pending event cannot have a published_at'
);

select * from finish();
rollback;
