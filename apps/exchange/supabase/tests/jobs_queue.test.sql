-- The jobs queue: enqueue, claim, checkpoints, retry, dead-letter, requeue and
-- purge, all through the service_role API the worker uses. A job that is
-- claimed and then abandoned is the "restart": its message reappears after the
-- visibility timeout (set_vt to now stands in for the wait) with its read count
-- and its checkpoints. Privileges are checked at the end.
--
-- The queues are emptied first, inside this transaction, so jobs committed by
-- the cron relay or other runs can't change the results. Everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(118);

delete from pgmq.q_jobs;
delete from pgmq.q_jobs_dead;
delete from jobs.steps;

-- ---------------------------------------------------------------------------
-- Enqueue
-- ---------------------------------------------------------------------------

set local role service_role;
set local request.jwt.claims to '{"role":"service_role"}';
create temp table made as
  select public.job_enqueue('test.echo', '{"n":1}') as job_id;
grant select on made to service_role;
select matches((select job_id from made), '^job_[0-9A-HJKMNP-TV-Z]{26}$', 'job_enqueue returns a job_ id');
reset role;

select results_eq(
  $$ select message from pgmq.q_jobs $$,
  $$ select jsonb_build_object('v', 1, 'job_id', (select job_id from made), 'type', 'test.echo',
                               'payload', '{"n":1}'::jsonb, 'event', null) $$,
  'the message has the agreed shape: v, job_id, type, payload and a null event'
);
select cmp_ok(
  (select vt from pgmq.q_jobs), '<=', clock_timestamp(),
  'a job enqueued with no delay is due at once'
);

-- ---------------------------------------------------------------------------
-- Claim, visibility, restart
-- ---------------------------------------------------------------------------

set local role service_role;
create temp table c1 as select * from public.job_claim();
grant select on c1 to service_role;
reset role;

select results_eq(
  $$ select attempt, job_id, type, payload, event, completed_steps, crashed from c1 $$,
  $$ select 1, (select job_id from made), 'test.echo'::text, '{"n":1}'::jsonb, null::jsonb, '{}'::jsonb, false $$,
  'job_claim returns the job on attempt 1 with no event, no completed steps and not crashed'
);
select is(
  (select msg_id from c1), (select msg_id from pgmq.q_jobs),
  'the msg_id it returns is the queue message''s id'
);

set local role service_role;
select is((select count(*) from public.job_claim()), 0::bigint, 'a second claim inside the visibility timeout gets nothing');
select lives_ok(
  $$ select public.job_complete_step((select job_id from made), 'load', '{"rows":3}') $$,
  'job_complete_step records a checkpoint'
);
select lives_ok(
  $$ select public.job_complete_step((select job_id from made), 'load', '{"rows":99}') $$,
  'completing the same step again is accepted'
);
reset role;

select results_eq(
  $$ select step, output from jobs.steps where job_id = (select job_id from made) $$,
  $$ values ('load'::text, '{"rows": 3}'::jsonb) $$,
  'a checkpoint is idempotent: one row, and the first output wins'
);

-- The worker dies without acking. The visibility timeout passes (now).
select pgmq.set_vt('jobs', (select msg_id from c1), 0);
set local role service_role;
create temp table c2 as select * from public.job_claim();
grant select on c2 to service_role;
reset role;

select results_eq(
  $$ select msg_id = (select msg_id from c1), attempt, job_id = (select job_id from made),
            completed_steps from c2 $$,
  $$ values (true, 2, true, '{"load": {"rows": 3}}'::jsonb) $$,
  'after the timeout the same job comes back as attempt 2 with its completed steps and their outputs'
);

-- ---------------------------------------------------------------------------
-- Retry
-- ---------------------------------------------------------------------------

set local role service_role;
select is(
  public.job_fail((select msg_id from c2), 'step two failed', 120),
  'retrying', 'job_fail without give_up says retrying'
);
select is((select count(*) from public.job_claim()), 0::bigint, 'a job waiting to retry is not handed out');
reset role;

select ok(
  (select vt from pgmq.q_jobs where msg_id = (select msg_id from c1))
    between now() + interval '115 seconds' and now() + interval '135 seconds',
  'the retry hides the job for the requested time'
);
select is(
  (select read_ct from pgmq.q_jobs where msg_id = (select msg_id from c1)), 2,
  'a retry keeps the read count'
);

-- retry clamps: 0 -> 1 s, huge -> 1 hour
set local role service_role;
select public.job_fail((select msg_id from c1), 'again', 0);
reset role;
select ok(
  (select vt from pgmq.q_jobs where msg_id = (select msg_id from c1)) between now() and now() + interval '15 seconds',
  'a retry delay below 1 second is raised to 1 second'
);
set local role service_role;
select public.job_fail((select msg_id from c1), 'again', 999999);
reset role;
select ok(
  (select vt from pgmq.q_jobs where msg_id = (select msg_id from c1))
    between now() + interval '3590 seconds' and now() + interval '3630 seconds',
  'a retry delay above 1 hour is cut to 1 hour'
);
set local role service_role;
select public.job_fail((select msg_id from c1), 'again', null);
reset role;
select ok(
  (select vt from pgmq.q_jobs where msg_id = (select msg_id from c1))
    between now() + interval '25 seconds' and now() + interval '45 seconds',
  'a null retry delay becomes 30 seconds'
);

-- ---------------------------------------------------------------------------
-- Dead letter
-- ---------------------------------------------------------------------------

set local role service_role;
select is(
  public.job_fail((select msg_id from c1), 'gave up here', 30, true, 'permanent'),
  'dead', 'job_fail with give_up says dead'
);
reset role;

select is((select count(*) from pgmq.q_jobs), 0::bigint, 'a dead job leaves the jobs queue');
select is(
  (select count(*) from pgmq.a_jobs where message ->> 'job_id' = (select job_id from made)), 1::bigint,
  'and its original message is archived'
);
select results_eq(
  $$ select message -> 'job' ->> 'job_id', message -> 'job' ->> 'type', message -> 'job' -> 'payload',
            message ->> 'error', (message ->> 'attempts')::int, message ->> 'reason',
            (message ->> 'failed_at')::timestamptz between now() - interval '1 minute' and now() + interval '1 minute'
     from pgmq.q_jobs_dead $$,
  $$ select (select job_id from made), 'test.echo'::text, '{"n":1}'::jsonb, 'gave up here'::text, 2,
            'permanent'::text, true $$,
  'the dead-letter message holds the job, the error, the attempts, the reason and the time'
);
select is(
  (select count(*) from jobs.steps where job_id = (select job_id from made)), 1::bigint,
  'the dead job keeps its checkpoints'
);

-- Every reason is accepted, a made-up one is not, an unknown message is "missing".
set local role service_role;
create temp table reasons as
  select r, public.job_enqueue('test.reason') as job_id
  from unnest(array['failed', 'permanent', 'unknown_type', 'invalid', 'crashed']) as r;
reset role;
select is(
  (select count(*) from (
     select public.job_fail(q.msg_id, 'e', 30, true, rs.r) as res
     from reasons rs join pgmq.q_jobs q on q.message ->> 'job_id' = rs.job_id) t
   where res = 'dead'),
  5::bigint, 'give_up works with each of the five reasons'
);
select is(
  (select string_agg(message ->> 'reason', ',' order by message ->> 'reason') from pgmq.q_jobs_dead
   where message -> 'job' ->> 'type' = 'test.reason'),
  'crashed,failed,invalid,permanent,unknown_type', 'and the dead letters record those reasons'
);
set local role service_role;
select throws_ok(
  $$ select public.job_fail(1, 'e', 30, true, 'because') $$,
  '22023', 'invalid reason', 'job_fail refuses a reason that is not one of the five'
);
select throws_ok(
  $$ select public.job_fail(1, 'e', 30, false, null) $$,
  '22023', 'invalid reason', 'job_fail refuses a null reason'
);
select is(public.job_fail(987654321, 'e', 30), 'missing', 'job_fail on an unknown message says missing and does not raise');
select is(public.job_fail(987654321, 'e', 30, true, 'failed'), 'missing', 'and so does giving up on one');
reset role;

-- error text is cut to 2000 characters
set local role service_role;
create temp table longerr as select public.job_enqueue('test.longerr') as job_id;
reset role;
select public.job_fail(
  (select msg_id from pgmq.q_jobs where message ->> 'job_id' = (select job_id from longerr)),
  repeat('x', 5000), 30, true, 'failed') as res \gset
select is(
  (select length(message ->> 'error') from pgmq.q_jobs_dead where message -> 'job' ->> 'job_id' = (select job_id from longerr)),
  2000, 'an error longer than 2000 characters is cut to 2000'
);

-- ---------------------------------------------------------------------------
-- Crashed workers
-- ---------------------------------------------------------------------------

delete from pgmq.q_jobs;
delete from pgmq.q_jobs_dead;
set local role service_role;
create temp table crash as select public.job_enqueue('test.crash', '{"c":1}') as job_id;
grant select on crash to service_role;
select is((select attempt from public.job_claim(5, 30, 2)), 1, 'claim 1 of a job that will crash: attempt 1');
reset role;
select pgmq.set_vt('jobs', (select msg_id from pgmq.q_jobs), 0);
set local role service_role;
select is((select attempt from public.job_claim(5, 30, 2)), 2, 'claim 2: attempt 2, the last one allowed');
reset role;
select pgmq.set_vt('jobs', (select msg_id from pgmq.q_jobs), 0);
set local role service_role;
select results_eq(
  $$ select attempt, job_id, type, payload, event, completed_steps, crashed from public.job_claim(5, 30, 2) $$,
  $$ select 2, (select job_id from crash), 'test.crash'::text, null::jsonb, null::jsonb, '{}'::jsonb, true $$,
  'claim 3 returns the job marked crashed: it was read more than 2 times'
);
reset role;

select is((select count(*) from pgmq.q_jobs), 0::bigint, 'the crashed job left the jobs queue');
select results_eq(
  $$ select message -> 'job' ->> 'job_id', message ->> 'reason', message ->> 'error', (message ->> 'attempts')::int
     from pgmq.q_jobs_dead $$,
  $$ select (select job_id from crash), 'crashed'::text, 'worker did not finish after 2 attempts'::text, 2 $$,
  'and is dead-lettered as crashed, with the number of attempts that ran'
);
select is(
  (select count(*) from pgmq.a_jobs where message ->> 'job_id' = (select job_id from crash)), 1::bigint,
  'the original of a crashed job is archived'
);

-- max attempts is clamped to 1..10
delete from pgmq.q_jobs;
delete from pgmq.q_jobs_dead;
set local role service_role;
create temp table low as select public.job_enqueue('test.clamp_max_low') as job_id;
grant select on low to service_role;
select is((select attempt from public.job_claim(5, 30, 0)), 1, 'max attempts 0 is raised to 1: attempt 1 still runs');
reset role;
select pgmq.set_vt('jobs', (select msg_id from pgmq.q_jobs), 0);
set local role service_role;
select results_eq(
  $$ select attempt, job_id, type, payload, event, completed_steps, crashed from public.job_claim(5, 30, 0) $$,
  $$ select 1, (select job_id from low), 'test.clamp_max_low'::text, null::jsonb, null::jsonb, '{}'::jsonb, true $$,
  'max attempts 0 is raised to 1: attempt 2 is dead-lettered and returned as crashed'
);
reset role;
select is(
  (select message ->> 'error' from pgmq.q_jobs_dead), 'worker did not finish after 1 attempts',
  'the message names the clamped limit (1)'
);

delete from pgmq.q_jobs;
delete from pgmq.q_jobs_dead;
set local role service_role;
create temp table high as select public.job_enqueue('test.clamp_max_high') as job_id;
grant select on high to service_role;
reset role;
update pgmq.q_jobs set read_ct = 10;
set local role service_role;
select results_eq(
  $$ select attempt, job_id, type, payload, event, completed_steps, crashed from public.job_claim(5, 30, 100) $$,
  $$ select 10, (select job_id from high), 'test.clamp_max_high'::text, null::jsonb, null::jsonb, '{}'::jsonb, true $$,
  'max attempts 100 is cut to 10: the 11th read is dead-lettered'
);
reset role;
select is(
  (select message ->> 'error' from pgmq.q_jobs_dead), 'worker did not finish after 10 attempts',
  'the message names the clamped limit (10)'
);

-- ---------------------------------------------------------------------------
-- Crashed jobs ahead of healthy ones
-- ---------------------------------------------------------------------------
-- A read count of 5 with 5 attempts allowed: the next read is one too many.
-- WITH ORDINALITY keeps the order the rows were returned in.

delete from pgmq.q_jobs;
delete from pgmq.q_jobs_dead;
set local role service_role;
create temp table ahead as select n, public.job_enqueue('test.gone') as job_id from generate_series(1, 3) as n;
create temp table behind as select public.job_enqueue('test.alive', '{"a":1}') as job_id;
select public.job_complete_step((select job_id from ahead where n = 1), 'load', '{"rows":1}');
grant select on ahead, behind to service_role;
reset role;
update pgmq.q_jobs set read_ct = 5 where message ->> 'type' = 'test.gone';
set local role service_role;
create temp table mixed as select * from public.job_claim(1, 30, 5) with ordinality;
grant select on mixed to service_role;
reset role;
select results_eq(
  $$ select job_id, type, attempt, payload, event, completed_steps, crashed from mixed order by ordinality $$,
  $$ select job_id, 'test.gone'::text, 5, null::jsonb, null::jsonb, '{}'::jsonb, true from ahead
     union all
     select job_id, 'test.alive'::text, 1, '{"a":1}'::jsonb, null::jsonb, '{}'::jsonb, false from behind $$,
  'one claim with a limit of 1 returns every crashed job ahead, marked, and then the healthy one'
);

-- One call reads at most 100 messages.
delete from pgmq.q_jobs;
delete from pgmq.q_jobs_dead;
set local role service_role;
select count(public.job_enqueue('test.gone')) as n from generate_series(1, 105) \gset
create temp table last_in_line as select public.job_enqueue('test.alive') as job_id;
grant select on last_in_line to service_role;
reset role;
update pgmq.q_jobs set read_ct = 5 where message ->> 'type' = 'test.gone';
set local role service_role;
create temp table first_call as select * from public.job_claim(1, 30, 5);
grant select on first_call to service_role;
reset role;
select results_eq(
  $$ select count(*), count(*) filter (where crashed) from first_call $$,
  $$ values (100::bigint, 100::bigint) $$,
  'a claim stops after 100 messages, here all of them crashed'
);
select results_eq(
  $$ select message ->> 'type', read_ct, vt <= clock_timestamp(), count(*) from pgmq.q_jobs group by 1, 2, 3 order by 1 $$,
  $$ values ('test.alive'::text, 0, true, 1::bigint), ('test.gone'::text, 5, true, 5::bigint) $$,
  'and leaves the other six unread and still due'
);
set local role service_role;
create temp table second_call as select * from public.job_claim(1, 30, 5) with ordinality;
grant select on second_call to service_role;
reset role;
select results_eq(
  $$ select type, crashed from second_call order by ordinality $$,
  $$ select 'test.gone'::text, true from generate_series(1, 5)
     union all select 'test.alive'::text, false $$,
  'the next claim returns the last five crashed jobs and then the healthy one'
);

-- A limit that doesn't divide 100: the last read is cut to what is left of the 100.
delete from pgmq.q_jobs;
delete from pgmq.q_jobs_dead;
set local role service_role;
select count(public.job_enqueue('test.gone')) as n from generate_series(1, 130) \gset
reset role;
update pgmq.q_jobs set read_ct = 5;
set local role service_role;
create temp table odd_cap as select * from public.job_claim(30, 30, 5);
grant select on odd_cap to service_role;
reset role;
select results_eq(
  $$ select count(*), count(*) filter (where crashed) from odd_cap $$,
  $$ values (100::bigint, 100::bigint) $$,
  'with a limit of 30 a claim still stops at exactly 100 messages'
);
select results_eq(
  $$ select read_ct, vt <= clock_timestamp(), count(*) from pgmq.q_jobs group by 1, 2 $$,
  $$ values (5, true, 30::bigint) $$,
  'and leaves the other thirty unread and still due'
);

-- A limit above 1: crashed rows don't use it up, no healthy job is read without
-- being returned, and a crashed row carries nothing over from the row before it.
-- Healthy job 1 comes first, with a payload, an event and a checkpoint, then the
-- crashed job 2.
delete from pgmq.q_jobs;
delete from pgmq.q_jobs_dead;
create temp table six as
  select n, app.new_id('job') as job_id,
         case when n = 2 then 'test.gone' else 'test.alive' end as type,
         jsonb_build_object('n', n) as payload,
         jsonb_build_object('id', 'evt_' || n, 'type', 'test.happened') as event
  from generate_series(1, 6) as n;
select pgmq.send('jobs', jsonb_build_object('v', 1, 'job_id', job_id, 'type', type, 'payload', payload, 'event', event))
from six order by n;
update pgmq.q_jobs set read_ct = 5 where message ->> 'type' = 'test.gone';
grant select on six to service_role;
set local role service_role;
select public.job_complete_step((select job_id from six where n = 1), 'load', '{"rows":1}');
create temp table three as select * from public.job_claim(3, 30, 5) with ordinality;
grant select on three to service_role;
reset role;
-- The order asserted is msg_id order. pgmq.read's UPDATE ... RETURNING does not
-- formally promise it, but the crashed row has to follow a healthy one here.
select results_eq(
  $$ select job_id, crashed, payload, event, completed_steps from three order by ordinality $$,
  $$ select job_id, n = 2,
            case when n <> 2 then payload end,
            case when n <> 2 then event end,
            case when n = 1 then '{"load":{"rows":1}}'::jsonb else '{}'::jsonb end
     from six where n <= 4 order by n $$,
  'a limit of 3 returns healthy jobs 1, 3 and 4 with their own data, and the crashed job 2 between them with none'
);
select results_eq(
  $$ select message ->> 'job_id', read_ct, vt <= clock_timestamp() from pgmq.q_jobs
     where msg_id not in (select msg_id from three) order by msg_id $$,
  $$ select job_id, 0, true from six where n > 4 order by n $$,
  'healthy jobs 5 and 6, beyond the limit, were not read and are still due'
);

-- Used-up messages that aren't shaped like a job don't stop the claim.
delete from pgmq.q_jobs;
delete from pgmq.q_jobs_dead;
delete from pgmq.a_jobs;
select pgmq.send('jobs', null::jsonb);
select pgmq.send('jobs', '"text"'::jsonb);
select pgmq.send('jobs', '[1]'::jsonb);
select pgmq.send('jobs', '{"type":"test.no_job_id"}'::jsonb);
update pgmq.q_jobs set read_ct = 5;
set local role service_role;
create temp table after_bad as select public.job_enqueue('test.alive') as job_id;
grant select on after_bad to service_role;
select lives_ok(
  $$ create temp table bad as select * from public.job_claim(1, 30, 5) with ordinality $$,
  'used-up messages that are not shaped like a job do not raise'
);
grant select on bad to service_role;
reset role;
select results_eq(
  $$ select job_id, type, attempt, payload, event, completed_steps, crashed from bad order by ordinality $$,
  $$ select null::text, t.type, 5, null::jsonb, null::jsonb, '{}'::jsonb, true
     from unnest(array[null, null, null, 'test.no_job_id']) as t(type)
     union all
     select job_id, 'test.alive'::text, 1, '{}'::jsonb, null::jsonb, '{}'::jsonb, false from after_bad $$,
  'each is returned as crashed, and the healthy job behind them is returned too'
);
select results_eq(
  $$ select message -> 'job', message ->> 'reason' from pgmq.q_jobs_dead order by msg_id $$,
  $$ values ('null'::jsonb, 'crashed'::text), ('"text"', 'crashed'), ('[1]', 'crashed'),
            ('{"type":"test.no_job_id"}', 'crashed') $$,
  'each is dead-lettered as crashed, as it was'
);
select results_eq(
  $$ select (select count(*) from pgmq.q_jobs), (select count(*) from pgmq.a_jobs) $$,
  $$ values (1::bigint, 4::bigint) $$,
  'and archived, leaving only the healthy job on the queue'
);

-- ---------------------------------------------------------------------------
-- Clamps on claim and enqueue
-- ---------------------------------------------------------------------------

delete from pgmq.q_jobs;
delete from pgmq.q_jobs_dead;
set local role service_role;
select public.job_enqueue('test.many') from generate_series(1, 60);
select is((select count(*) from public.job_claim(0, 30, 5)), 1::bigint, 'a limit of 0 is raised to 1');
select is((select count(*) from public.job_claim(null, 30, 5)), 5::bigint, 'a null limit becomes 5');
select is((select count(*) from public.job_claim(1000, 30, 5)), 50::bigint, 'a limit of 1000 is cut to 50');
reset role;

delete from pgmq.q_jobs;
set local role service_role;
select public.job_enqueue('test.vt_low');
select count(*) as n from public.job_claim(5, 1, 5) \gset
reset role;
select ok(
  (select vt from pgmq.q_jobs) between now() + interval '25 seconds' and now() + interval '45 seconds',
  'a visibility timeout of 1 second is raised to 30 seconds'
);
update pgmq.q_jobs set vt = now();
set local role service_role;
select count(*) as n from public.job_claim(5, 100000, 5) \gset
reset role;
select ok(
  (select vt from pgmq.q_jobs) between now() + interval '890 seconds' and now() + interval '930 seconds',
  'a visibility timeout of 100000 seconds is cut to 15 minutes'
);

delete from pgmq.q_jobs;
set local role service_role;
select public.job_enqueue('test.delay', '{}', 99999);
select public.job_enqueue('test.neg', '{}', -50);
select public.job_enqueue('test.nulldelay', '{}', null);
reset role;
select ok(
  (select vt from pgmq.q_jobs where message ->> 'type' = 'test.delay')
    between now() + interval '3590 seconds' and now() + interval '3630 seconds',
  'an enqueue delay above 1 hour is cut to 1 hour'
);
select ok(
  (select bool_and(vt <= clock_timestamp() + interval '1 second') from pgmq.q_jobs where message ->> 'type' in ('test.neg', 'test.nulldelay')),
  'a negative or null enqueue delay means no delay'
);

-- Enqueue validation
set local role service_role;
select throws_ok($$ select public.job_enqueue('Bad Type') $$, '22023', 'invalid job type', 'job_enqueue refuses a job type that is not lowercase words');
select throws_ok($$ select public.job_enqueue(null) $$, '22023', 'invalid job type', 'job_enqueue refuses a null job type');
select throws_ok($$ select public.job_enqueue(repeat('a', 65)) $$, '22023', 'invalid job type', 'job_enqueue refuses a job type over 64 characters');
select throws_ok($$ select public.job_enqueue('ok.type', '[1]') $$, '22023', 'payload must be a JSON object up to 64 KiB', 'job_enqueue refuses a payload that is not an object');
select throws_ok($$ select public.job_enqueue('ok.type', null) $$, '22023', 'payload must be a JSON object up to 64 KiB', 'job_enqueue refuses a null payload');
select throws_ok(
  $$ select public.job_enqueue('ok.type', jsonb_build_object('big', repeat('x', 70000))) $$,
  '22023', 'payload must be a JSON object up to 64 KiB', 'job_enqueue refuses a payload over 64 KiB'
);
select lives_ok($$ select public.job_enqueue('ok.type', '{}', 0) $$, 'a valid enqueue still works after the refusals');
select lives_ok($$ select public.job_enqueue('sample.organization_digest:v2-x') $$, 'a job type may use dots, colons, underscores and dashes');
reset role;

-- Checkpoint validation (the table's checks)
set local role service_role;
select throws_ok($$ select public.job_complete_step('not-a-job', 'load') $$, '23514', null, 'a checkpoint needs a job_ id');
select throws_ok($$ select public.job_complete_step('job_0000000000000000000000000A', 'Bad Step') $$, '23514', null, 'a checkpoint step must be a lowercase identifier');
select throws_ok($$ select public.job_complete_step('job_0000000000000000000000000A', 'ok', '[]') $$, '23514', null, 'a checkpoint output must be a JSON object');
select throws_ok(
  $$ select public.job_complete_step('job_0000000000000000000000000A', 'ok', jsonb_build_object('big', repeat('x', 70000))) $$,
  '23514', null, 'a checkpoint output over 64 KiB is refused'
);
select lives_ok($$ select public.job_complete_step('job_0000000000000000000000000A', 'ok', null) $$, 'a null checkpoint output is stored as {}');
reset role;
select is(
  (select output from jobs.steps where job_id = 'job_0000000000000000000000000A' and step = 'ok'),
  '{}'::jsonb, 'and reads back as an empty object'
);

-- ---------------------------------------------------------------------------
-- Succeed
-- ---------------------------------------------------------------------------

delete from pgmq.q_jobs;
delete from pgmq.a_jobs;
set local role service_role;
create temp table ok1 as select public.job_enqueue('test.ok') as job_id;
create temp table ok1c as select * from public.job_claim();
grant select on ok1c to service_role;
select lives_ok($$ select public.job_succeed((select msg_id from ok1c)) $$, 'job_succeed archives the job');
select lives_ok($$ select public.job_succeed((select msg_id from ok1c)) $$, 'archiving it a second time is harmless');
reset role;
select results_eq(
  $$ select (select count(*) from pgmq.q_jobs), (select count(*) from pgmq.a_jobs where message ->> 'job_id' = (select job_id from ok1)) $$,
  $$ values (0::bigint, 1::bigint) $$,
  'a succeeded job is out of the queue and in the archive'
);

-- ---------------------------------------------------------------------------
-- Requeue a dead job
-- ---------------------------------------------------------------------------

delete from pgmq.q_jobs;
delete from pgmq.q_jobs_dead;
set local role service_role;
create temp table rq as select public.job_enqueue('test.requeue', '{"r":1}') as job_id;
grant select on rq to service_role;
create temp table rqc as select * from public.job_claim();
grant select on rqc to service_role;
select public.job_complete_step((select job_id from rq), 'first', '{"ok":true}');
select public.job_fail((select msg_id from rqc), 'broken', 30, true, 'failed');
reset role;

create temp table dead as select msg_id from pgmq.q_jobs_dead;
select is(jobs.requeue_dead((select msg_id from dead)), (select job_id from rq), 'requeue_dead returns the job_id');
select results_eq(
  $$ select message ->> 'job_id', message ->> 'type', message -> 'payload', read_ct from pgmq.q_jobs $$,
  $$ select (select job_id from rq), 'test.requeue'::text, '{"r": 1}'::jsonb, 0 $$,
  'the job is back on the queue as it was enqueued, with a fresh read count'
);
select is((select count(*) from pgmq.q_jobs_dead), 0::bigint, 'and gone from the dead-letter queue');
select is(
  (select count(*) from pgmq.a_jobs_dead where msg_id = (select msg_id from dead)), 1::bigint,
  'the dead letter is archived'
);
set local role service_role;
select results_eq(
  $$ select attempt, completed_steps from public.job_claim() $$,
  $$ values (1, '{"first": {"ok": true}}'::jsonb) $$,
  'the requeued job runs as attempt 1 and keeps its checkpoints'
);
reset role;
select throws_ok($$ select jobs.requeue_dead(123456789) $$, 'P0002', 'no dead job with that message id', 'requeue_dead of an unknown message raises');

-- ---------------------------------------------------------------------------
-- Purge
-- ---------------------------------------------------------------------------

delete from pgmq.q_jobs;
delete from pgmq.q_jobs_dead;
delete from pgmq.a_jobs;
delete from pgmq.a_jobs_dead;
delete from jobs.steps;
delete from cron.job_run_details;

-- old and new archived jobs, each with a checkpoint
create temp table pj as
  select label, app.new_id('job') as job_id
  from unnest(array['old', 'new', 'waiting_dead', 'queued']) as label;
insert into pgmq.a_jobs (msg_id, read_ct, enqueued_at, archived_at, vt, message) values
  (9001, 1, now() - interval '30 days', now() - interval '20 days', now() - interval '20 days',
   jsonb_build_object('job_id', (select job_id from pj where label = 'old'))),
  (9002, 1, now() - interval '3 days', now() - interval '2 days', now() - interval '2 days',
   jsonb_build_object('job_id', (select job_id from pj where label = 'new')));
insert into pgmq.a_jobs_dead (msg_id, read_ct, enqueued_at, archived_at, vt, message) values
  (9003, 0, now() - interval '30 days', now() - interval '20 days', now() - interval '20 days', '{"job":{}}'),
  (9004, 0, now() - interval '3 days', now() - interval '2 days', now() - interval '2 days', '{"job":{}}');
select pgmq.send('jobs_dead', jsonb_build_object('job', jsonb_build_object('job_id', (select job_id from pj where label = 'waiting_dead'))));
select pgmq.send('jobs', jsonb_build_object('job_id', (select job_id from pj where label = 'queued')));
insert into jobs.steps (job_id, step, completed_at)
  select job_id, 'one', now() - interval '25 days' from pj;
insert into jobs.steps (job_id, step, completed_at)
  select job_id, 'recent', now() - interval '1 day' from pj where label = 'old';
insert into jobs.steps (job_id, step, completed_at) values (app.new_id('job'), 'orphan', now() - interval '25 days');
insert into cron.job_run_details (jobid, runid, status, start_time, end_time) values
  (1, 900001, 'succeeded', now() - interval '10 days', now() - interval '10 days'),
  (1, 900002, 'succeeded', now() - interval '1 day', now() - interval '1 day');

select jobs.purge();

select results_eq(
  $$ select msg_id from pgmq.a_jobs order by msg_id $$, $$ values (9002::bigint) $$,
  'purge removes archived jobs past retention and keeps newer ones'
);
select results_eq(
  $$ select msg_id from pgmq.a_jobs_dead order by msg_id $$, $$ values (9004::bigint) $$,
  'and archived dead letters past retention'
);
select results_eq(
  $$ select label, step from pj join jobs.steps s using (job_id) order by label, step $$,
  $$ values ('new'::text, 'one'::text), ('old', 'recent'), ('queued', 'one'), ('waiting_dead', 'one') $$,
  'purge removes old checkpoints of jobs that are gone, and keeps those of archived, queued and dead-lettered jobs and recent ones'
);
select is(
  (select count(*) from jobs.steps where step = 'orphan'), 0::bigint,
  'an old checkpoint with no job anywhere is removed'
);
select results_eq(
  $$ select runid from cron.job_run_details where runid in (900001, 900002) order by runid $$, $$ values (900002::bigint) $$,
  'purge trims cron.job_run_details to 7 days'
);
select lives_ok($$ select jobs.purge('1 hour') $$, 'purge takes a retention argument');
select is((select count(*) from pgmq.a_jobs), 0::bigint, 'with a shorter retention the newer archived job goes too');

-- ---------------------------------------------------------------------------
-- Durability
-- ---------------------------------------------------------------------------

select is(
  (select string_agg(c.relname::text, ',' order by c.relname::text) from pg_class c
   where c.relnamespace = 'pgmq'::regnamespace and c.relname in ('q_jobs', 'q_jobs_dead', 'a_jobs', 'a_jobs_dead')
     and c.relpersistence = 'p'),
  'a_jobs,a_jobs_dead,q_jobs,q_jobs_dead',
  'the queue and archive tables are logged (relpersistence p), so messages survive a Postgres restart'
);
select is(
  (select count(*) from pg_class where relnamespace = 'jobs'::regnamespace and relkind = 'r' and relpersistence <> 'p'),
  0::bigint, 'and so are the checkpoint and subscription tables'
);

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

select is(
  (select string_agg(r.rolname, ',' order by r.rolname) from pg_roles r
   where r.rolname in ('anon', 'authenticated', 'service_role')
     and (select bool_and(has_function_privilege(r.rolname, p.oid, 'EXECUTE'))
          from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('job_enqueue', 'job_claim', 'job_complete_step', 'job_succeed', 'job_fail', 'job_relay_outbox'))),
  'service_role', 'only service_role can execute the job_* functions'
);
select is(
  (select count(*) from pg_proc p
   where p.pronamespace = 'jobs'::regnamespace
     and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE')
          or has_function_privilege('service_role', p.oid, 'EXECUTE'))),
  0::bigint, 'no API role can execute any function in the jobs schema'
);

set local role service_role;
select throws_ok($$ select jobs.requeue_dead(1) $$, '42501', null, 'service_role cannot call jobs.requeue_dead');
select throws_ok($$ select jobs.purge() $$, '42501', null, 'service_role cannot call jobs.purge');
select throws_ok($$ select jobs.dead_letter('{}', 'e', 1, 'failed') $$, '42501', null, 'service_role cannot call jobs.dead_letter');
select throws_ok($$ select * from jobs.steps $$, '42501', null, 'service_role cannot read the checkpoint table directly');
select throws_ok($$ select * from jobs.subscriptions $$, '42501', null, 'service_role cannot read the subscriptions table directly');
select throws_ok($$ select pgmq.send('jobs', '{}') $$, '42501', null, 'service_role cannot call pgmq.send');
select throws_ok($$ select * from pgmq.q_jobs $$, '42501', null, 'service_role cannot read the queue table directly');
select throws_ok($$ select * from pgmq.q_jobs_dead $$, '42501', null, 'service_role cannot read the dead-letter table directly');
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';
select throws_ok($$ select public.job_enqueue('test.nope') $$, '42501', null, 'authenticated cannot call job_enqueue');
select throws_ok($$ select * from public.job_claim() $$, '42501', null, 'authenticated cannot call job_claim');
select throws_ok($$ select public.job_complete_step('job_0000000000000000000000000A', 'x') $$, '42501', null, 'authenticated cannot call job_complete_step');
select throws_ok($$ select public.job_succeed(1) $$, '42501', null, 'authenticated cannot call job_succeed');
select throws_ok($$ select public.job_fail(1, 'e', 30) $$, '42501', null, 'authenticated cannot call job_fail');
select throws_ok($$ select * from pgmq.q_jobs $$, '42501', null, 'authenticated cannot read the queue table');
select throws_ok($$ select * from jobs.steps $$, '42501', null, 'authenticated cannot read the checkpoint table');
reset role;

set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select throws_ok($$ select public.job_enqueue('test.nope') $$, '42501', null, 'anon cannot call job_enqueue');
select throws_ok($$ select * from public.job_claim() $$, '42501', null, 'anon cannot call job_claim');
select throws_ok($$ select public.job_fail(1, 'e', 30) $$, '42501', null, 'anon cannot call job_fail');
select throws_ok($$ select * from pgmq.q_jobs $$, '42501', null, 'anon cannot read the queue table');
reset role;

-- A stray grant later must not be enough: each function checks the caller itself.
grant execute on function
  public.job_enqueue(text, jsonb, integer),
  public.job_claim(integer, integer, integer),
  public.job_complete_step(text, text, jsonb),
  public.job_succeed(bigint),
  public.job_fail(bigint, text, integer, boolean, text)
to authenticated, anon;
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';
select throws_ok($$ select public.job_enqueue('test.nope') $$, '42501', 'not allowed', 'with a stray grant, authenticated still gets 42501 from job_enqueue');
select throws_ok($$ select * from public.job_claim() $$, '42501', 'not allowed', 'with a stray grant, authenticated still gets 42501 from job_claim');
select throws_ok($$ select public.job_complete_step('job_0000000000000000000000000A', 'x') $$, '42501', 'not allowed', 'with a stray grant, authenticated still gets 42501 from job_complete_step');
select throws_ok($$ select public.job_succeed(1) $$, '42501', 'not allowed', 'with a stray grant, authenticated still gets 42501 from job_succeed');
select throws_ok($$ select public.job_fail(1, 'e', 30) $$, '42501', 'not allowed', 'with a stray grant, authenticated still gets 42501 from job_fail');
reset role;
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select throws_ok($$ select * from public.job_claim() $$, '42501', 'not allowed', 'with a stray grant, anon still gets 42501 from job_claim');
reset role;

select * from finish();
rollback;
