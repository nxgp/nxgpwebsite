-- The outbox relay: a pending domain event becomes one job per subscription and
-- is marked published, in one transaction. A failing event is backed off and
-- eventually marked dead without blocking the others, and a dead event can be
-- put back by hand.
--
-- Events already committed in the database (from other runs) are marked
-- published first, inside this transaction, so the counts here are ours alone.
-- The queues are emptied the same way. Everything rolls back. Subscriptions
-- other than the seeded organization.created one are test-only, and are also
-- rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(70);

update public.domain_events set status = 'published', published_at = now(), last_error = null where status = 'pending';
delete from pgmq.q_jobs;
delete from pgmq.q_jobs_dead;
\ir _fixtures.psql

-- ---------------------------------------------------------------------------
-- A real write, relayed through the seeded subscription
-- ---------------------------------------------------------------------------

select is(
  (select array_agg(job_type) from jobs.subscriptions where event_type = 'organization.created'),
  array['sample.organization_digest'], 'organization.created is subscribed to the sample job'
);

set local role authenticated;
set local request.jwt.claims to :'ana';
create temp table org as select * from public.create_organization('Relay Test Org');
grant select on org to authenticated;
reset role;

select is(
  (select status::text from public.domain_events where org_id = (select id from org) and type = 'organization.created'),
  'pending', 'a new organization''s event starts out pending'
);

set local role service_role;
set local request.jwt.claims to '{"role":"service_role"}';
select is(public.job_relay_outbox(100), 1, 'job_relay_outbox (as service_role) publishes the one pending event');
reset role;

select results_eq(
  $$ select status::text, attempts, published_at is not null, last_attempt_at is not null, last_error is null
     from public.domain_events where org_id = (select id from org) $$,
  $$ values ('published'::text, 1, true, true, true) $$,
  'the event is published with its time, attempts 1 and no error'
);
select is((select count(*) from pgmq.q_jobs), 1::bigint, 'and exactly one job is on the queue');
select results_eq(
  $$ select (message ->> 'v')::int, message ->> 'job_id' ~ '^job_[0-9A-HJKMNP-TV-Z]{26}$', message ->> 'type',
            message -> 'event' ->> 'id' = e.id, message -> 'event' ->> 'type', message -> 'event' ->> 'org_id',
            message -> 'event' ->> 'subject_type', message -> 'event' ->> 'subject_id',
            (message -> 'event' ->> 'occurred_at')::timestamptz = e.occurred_at,
            message -> 'payload' = e.payload
     from pgmq.q_jobs, public.domain_events e where e.org_id = (select id from org) $$,
  $$ select 1, true, 'sample.organization_digest'::text, true, 'organization.created'::text, (select id from org),
            'organization'::text, (select id from org), true, true $$,
  'the job message carries the event''s id, type, org, subject, time and payload, and the sample job type'
);
select is(
  (select array_agg(k order by k) from (select jsonb_object_keys(message -> 'event') k from pgmq.q_jobs) t),
  array['id', 'occurred_at', 'org_id', 'subject_id', 'subject_type', 'type'],
  'the event object has exactly those six fields (no actor, no transaction id)'
);
select is(public.job_relay_outbox(100), 0, 'a second relay run publishes nothing');
select is((select count(*) from pgmq.q_jobs), 1::bigint, 'and queues nothing new');
select is(
  (select attempts from public.domain_events where org_id = (select id from org)), 1,
  'and does not touch the published event'
);

-- ---------------------------------------------------------------------------
-- Several subscribers, none, and other states
-- ---------------------------------------------------------------------------

delete from pgmq.q_jobs;
insert into jobs.subscriptions (event_type, job_type) values
  ('test.fanout', 'test.job_b'), ('test.fanout', 'test.job_a'), ('test.other', 'test.job_c');
create temp table ev as
  select app.emit_event('test.fanout', 'thing', 'thing_1', '{"a":1,"nested":{"b":[1,2]}}', 'org_0000000000000000000000000A') as fanout,
         app.emit_event('test.nobody', 'thing', 'thing_2', '{}', null) as nobody;
select is(jobs.relay_outbox(100), 2, 'two pending events are published');
select results_eq(
  $$ select message ->> 'type', message -> 'event' ->> 'id', message -> 'payload'
     from pgmq.q_jobs order by message ->> 'type' $$,
  $$ values ('test.job_a'::text, (select fanout from ev), '{"a": 1, "nested": {"b": [1, 2]}}'::jsonb),
            ('test.job_b'::text, (select fanout from ev), '{"a": 1, "nested": {"b": [1, 2]}}'::jsonb) $$,
  'an event with two subscribers makes one job for each, with the same event and payload'
);
select is((select count(distinct message ->> 'job_id') from pgmq.q_jobs), 2::bigint, 'each job has its own job_id');
select results_eq(
  $$ select id = (select nobody from ev), status::text, attempts, published_at is not null, org_id is null
     from public.domain_events where id = (select nobody from ev) $$,
  $$ values (true, 'published'::text, 1, true, true) $$,
  'an event with no subscriber is published and makes no job'
);
select is(
  (select count(*) from pgmq.q_jobs where message -> 'event' ->> 'id' = (select nobody from ev)), 0::bigint,
  'no job mentions the event with no subscriber'
);
select is(
  (select count(*) from pgmq.q_jobs where message ->> 'type' = 'test.job_c'), 0::bigint,
  'a subscription for another event type is not used'
);

-- an event that is not due yet is skipped
delete from pgmq.q_jobs;
create temp table later as select app.emit_event('test.fanout', 'thing', 'thing_3') as id;
update public.domain_events set available_at = now() + interval '10 minutes' where id = (select id from later);
select is(jobs.relay_outbox(100), 0, 'an event whose available_at is in the future is not relayed');
select is((select status::text from public.domain_events where id = (select id from later)), 'pending', 'and stays pending');
select is((select count(*) from pgmq.q_jobs), 0::bigint, 'and queues nothing');
update public.domain_events set available_at = now() where id = (select id from later);
select is(jobs.relay_outbox(100), 1, 'once it is due it is relayed');
select is((select count(*) from pgmq.q_jobs), 2::bigint, 'with a job for each of its two subscribers');

-- processing (and other states) are never touched
delete from pgmq.q_jobs;
create temp table busy as select app.emit_event('test.fanout', 'thing', 'thing_4') as id;
update public.domain_events set status = 'processing' where id = (select id from busy);
select is(jobs.relay_outbox(100), 0, 'an event in processing is not relayed');
select results_eq(
  $$ select status::text, attempts from public.domain_events where id = (select id from busy) $$,
  $$ values ('processing'::text, 0) $$, 'and is left exactly as it was'
);
update public.domain_events set status = 'dead', last_error = 'x' where id = (select id from busy);
select is(jobs.relay_outbox(100), 0, 'a dead event is not relayed either');
select is((select count(*) from pgmq.q_jobs), 0::bigint, 'and nothing was queued');

-- ---------------------------------------------------------------------------
-- Order and limits
-- ---------------------------------------------------------------------------

delete from pgmq.q_jobs;
update public.domain_events set status = 'published', published_at = now() where status = 'pending';
insert into public.domain_events (id, type, subject_type, subject_id, actor_type, actor_id, occurred_at) values
  ('evt_000000000000000000000000C3', 'test.order', 'thing', 'c', 'system', 'test', now() - interval '1 minute'),
  ('evt_000000000000000000000000A1', 'test.order', 'thing', 'a', 'system', 'test', now() - interval '3 minutes'),
  ('evt_000000000000000000000000B2', 'test.order', 'thing', 'b', 'system', 'test', now() - interval '2 minutes');
select is(jobs.relay_outbox(2), 2, 'a limit of 2 publishes 2 of 3');
select results_eq(
  $$ select id from public.domain_events where type = 'test.order' and status = 'published' order by id $$,
  $$ values ('evt_000000000000000000000000A1'::text), ('evt_000000000000000000000000B2') $$,
  'and they are the oldest by occurred_at'
);
select is(jobs.relay_outbox(0), 1, 'a limit of 0 is raised to 1');
select is(
  (select count(*) from public.domain_events where type = 'test.order' and status = 'pending'), 0::bigint,
  'so the last one is published now'
);
insert into public.domain_events (type, subject_type, subject_id, actor_type, actor_id)
  select 'test.bulk', 'thing', g::text, 'system', 'test' from generate_series(1, 510) g;
select is(jobs.relay_outbox(100000), 500, 'a limit of 100000 is cut to 500');
select is(jobs.relay_outbox(null), 10, 'a null limit means 100, so the last 10 go');

-- ---------------------------------------------------------------------------
-- Failure, backoff, dead
-- ---------------------------------------------------------------------------

delete from pgmq.q_jobs;
create function pg_temp.explode() returns trigger language plpgsql as $$
begin
  if new.message ->> 'type' = 'test.explode' then
    raise exception 'boom: subscriber refused';
  elsif new.message ->> 'type' = 'test.explode_long' then
    raise exception '%', repeat('e', 3000);
  end if;
  return new;
end
$$;
create trigger explode before insert on pgmq.q_jobs for each row execute function pg_temp.explode();

insert into jobs.subscriptions (event_type, job_type) values
  ('test.boom', 'test.aaa_ok'), ('test.boom', 'test.explode'), ('test.longboom', 'test.explode_long');
create temp table bad as
  select app.emit_event('test.boom', 'thing', 'bad', '{"x":1}') as id,
         app.emit_event('test.fanout', 'thing', 'good') as good_id,
         app.emit_event('test.longboom', 'thing', 'long') as long_id;
select is(jobs.relay_outbox(100), 1, 'one failing event does not stop the others: the good one is published');
select results_eq(
  $$ select status::text, attempts, last_error, last_attempt_at = now(), available_at - now()
     from public.domain_events where id = (select id from bad) $$,
  $$ values ('pending'::text, 1, 'boom: subscriber refused'::text, true, interval '30 seconds') $$,
  'the failing event stays pending with attempts 1, the error message only, and a 30 second backoff'
);
select is(
  (select status::text from public.domain_events where id = (select good_id from bad)), 'published',
  'the good event is published'
);
select is(
  (select count(*) from pgmq.q_jobs where message ->> 'type' = 'test.aaa_ok'), 0::bigint,
  'a failed event leaves no partial jobs: the message sent before the failure was rolled back'
);
select is(
  (select length(last_error) from public.domain_events where id = (select long_id from bad)), 2000,
  'an error longer than 2000 characters is cut to 2000'
);
select is(
  (select published_at from public.domain_events where id = (select id from bad)), null::timestamptz,
  'a failing event has no published_at'
);
select is(jobs.relay_outbox(100), 0, 'the failing events are not retried before they are due');

-- Fail again and again, each time making it due: the backoff doubles up to an
-- hour, and the tenth failed attempt makes the event dead.
create temp table backoff (n integer, delay interval, status text);
insert into backoff
  select attempts, available_at - last_attempt_at, status::text from public.domain_events where id = (select id from bad);
do $$
declare
  v_id text := (select id from bad);
begin
  for i in 1..9 loop
    update public.domain_events set available_at = now() where id = v_id and status = 'pending';
    perform jobs.relay_outbox(100);
    insert into backoff
      select attempts, available_at - last_attempt_at, status::text from public.domain_events where id = v_id;
  end loop;
end
$$;
select results_eq(
  $$ select n, delay, status from backoff order by n $$,
  $$ values (1, interval '30 seconds', 'pending'::text), (2, interval '60 seconds', 'pending'),
            (3, interval '120 seconds', 'pending'), (4, interval '240 seconds', 'pending'),
            (5, interval '480 seconds', 'pending'), (6, interval '960 seconds', 'pending'),
            (7, interval '1920 seconds', 'pending'), (8, interval '1 hour', 'pending'),
            (9, interval '1 hour', 'pending'), (10, interval '1 hour', 'dead') $$,
  'backoff is 30 seconds doubled each attempt, capped at an hour, and the 10th attempt makes the event dead'
);
select results_eq(
  $$ select status::text, attempts, last_error from public.domain_events where id = (select id from bad) $$,
  $$ values ('dead'::text, 10, 'boom: subscriber refused'::text) $$,
  'the dead event keeps its attempts and last error'
);
update public.domain_events set available_at = now() where id = (select id from bad);
select is(jobs.relay_outbox(100), 0, 'a dead event is not relayed again, even when due');
select is(
  (select attempts from public.domain_events where id = (select id from bad)), 10, 'and its attempts do not move'
);

-- retry_event
select lives_ok($$ select jobs.retry_event((select id from bad)) $$, 'jobs.retry_event accepts a dead event');
select results_eq(
  $$ select status::text, last_error, available_at = now(), attempts, published_at is null
     from public.domain_events where id = (select id from bad) $$,
  $$ values ('pending'::text, 'boom: subscriber refused'::text, true, 0, true) $$,
  'it goes back to pending, due now, with its last error kept and attempts reset to 0'
);
select is(jobs.relay_outbox(100), 0, 'while the cause remains the retried event fails again');
select results_eq(
  $$ select status::text, attempts, available_at - last_attempt_at
     from public.domain_events where id = (select id from bad) $$,
  $$ values ('pending'::text, 1, interval '30 seconds') $$,
  'and, with a fresh budget, it starts its backoff over (attempts 1, 30 seconds) instead of going straight back to dead'
);
drop trigger explode on pgmq.q_jobs;
update public.domain_events set available_at = now() where id in ((select id from bad), (select long_id from bad));
select is(jobs.relay_outbox(100), 2, 'with the cause fixed, the retried event and the one waiting out its backoff are relayed');
select results_eq(
  $$ select id, status::text, attempts, published_at is not null
     from public.domain_events where id in ((select id from bad), (select long_id from bad))
     order by id = (select id from bad) desc $$,
  $$ values ((select id from bad), 'published'::text, 2, true), ((select long_id from bad), 'published'::text, 2, true) $$,
  'and both are published, with their attempts counted'
);
select is(
  (select count(*) from pgmq.q_jobs where message ->> 'type' in ('test.aaa_ok', 'test.explode')), 2::bigint,
  'the retried event queued a job for each subscriber'
);
select throws_ok(
  $$ select jobs.retry_event((select id from bad)) $$, 'P0002', 'no dead event with that id',
  'retry_event refuses an event that is not dead'
);
select throws_ok(
  $$ select jobs.retry_event('evt_00000000000000000000000000') $$, 'P0002', 'no dead event with that id',
  'retry_event refuses an unknown event'
);

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

select ok(has_function_privilege('service_role', 'public.job_relay_outbox(integer)', 'EXECUTE'), 'service_role can execute job_relay_outbox');
select ok(not has_function_privilege('authenticated', 'public.job_relay_outbox(integer)', 'EXECUTE'), 'authenticated cannot execute job_relay_outbox');
select ok(not has_function_privilege('anon', 'public.job_relay_outbox(integer)', 'EXECUTE'), 'anon cannot execute job_relay_outbox');
set local role service_role;
select throws_ok($$ select jobs.relay_outbox(100) $$, '42501', null, 'service_role cannot call jobs.relay_outbox directly');
select throws_ok($$ select jobs.retry_event('evt_00000000000000000000000000') $$, '42501', null, 'service_role cannot call jobs.retry_event');
select throws_ok($$ select jobs.tick() $$, '42501', null, 'service_role cannot call jobs.tick');
select throws_ok($$ select jobs.kick_worker() $$, '42501', null, 'service_role cannot call jobs.kick_worker');
select throws_ok($$ select * from jobs.subscriptions $$, '42501', null, 'service_role cannot read the subscriptions table');
select throws_ok($$ insert into jobs.subscriptions values ('a.b', 'c') $$, '42501', null, 'service_role cannot add a subscription');
reset role;

set local role authenticated;
set local request.jwt.claims to :'ana';
select throws_ok($$ select public.job_relay_outbox(100) $$, '42501', null, 'authenticated cannot call job_relay_outbox');
select throws_ok($$ insert into jobs.subscriptions values ('a.b', 'c') $$, '42501', null, 'authenticated cannot add a subscription');
reset role;
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select throws_ok($$ select public.job_relay_outbox(100) $$, '42501', null, 'anon cannot call job_relay_outbox');
reset role;

grant execute on function public.job_relay_outbox(integer) to authenticated, anon;
set local role authenticated;
set local request.jwt.claims to :'ana';
select throws_ok($$ select public.job_relay_outbox(100) $$, '42501', 'not allowed', 'with a stray grant, authenticated still gets 42501 from job_relay_outbox');
reset role;
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select throws_ok($$ select public.job_relay_outbox(100) $$, '42501', 'not allowed', 'with a stray grant, anon still gets 42501 from job_relay_outbox');
reset role;

-- Subscriptions are shaped like events and jobs.
select throws_ok($$ insert into jobs.subscriptions values ('NoDots', 'ok.job') $$, '23514', null, 'a subscription event type must be dotted lowercase words');
select throws_ok($$ insert into jobs.subscriptions values ('ok.event', 'Bad Job') $$, '23514', null, 'a subscription job type must be a lowercase identifier');
select throws_ok($$ insert into jobs.subscriptions values ('organization.created', 'sample.organization_digest') $$, '23505', null, 'a subscription cannot be added twice');
select ok(
  (select relrowsecurity from pg_class where oid = 'jobs.subscriptions'::regclass)
  and (select relrowsecurity from pg_class where oid = 'jobs.steps'::regclass),
  'row-level security is on for both jobs tables'
);
select is(
  (select count(*) from pg_policy where polrelid in ('jobs.subscriptions'::regclass, 'jobs.steps'::regclass)),
  0::bigint, 'and neither has a policy, so no one but the owner reads them'
);

select * from finish();
rollback;
