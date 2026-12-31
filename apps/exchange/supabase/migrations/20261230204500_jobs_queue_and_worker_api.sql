-- Nx Exchange foundation, part 5: background jobs, the queue and the worker API
-- (NXGP-23, spec §13 module rules, §14).
--
-- Jobs run on pgmq: a `jobs` queue for work and a `jobs_dead` queue for work
-- that gave up. Both are logged tables, so messages survive a restart. The
-- worker (a Next.js route, built separately) reaches them only through the
-- job_* functions in `public`, which only service_role can run. The relay
-- that turns domain events into jobs, and the schedule, are in the next
-- migration.

-- ---------------------------------------------------------------------------
-- Extensions
-- ---------------------------------------------------------------------------

create extension if not exists pgmq;                          -- schema pgmq, owned by postgres
create extension if not exists pg_net with schema extensions; -- functions in `net`, owned by supabase_admin
create extension if not exists pg_cron with schema pg_catalog;

-- ---------------------------------------------------------------------------
-- Schema, queues and bookkeeping tables
-- ---------------------------------------------------------------------------

-- Job bookkeeping lives outside the Data API: nobody but postgres has usage.
-- (config.jsonc exposes only `public` and `graphql_public`.)
create schema jobs;
revoke all on schema jobs from public, anon, authenticated, service_role;

select pgmq.create('jobs');       -- work to do
select pgmq.create('jobs_dead');  -- work that gave up; nothing reads it automatically

-- Checkpoints: a retried job skips the steps that already finished, and gets
-- their outputs.
create table jobs.steps (
  job_id text not null check (job_id ~ '^job_[0-9A-HJKMNP-TV-Z]{26}$'),
  step text not null check (step ~ '^[a-z][a-z0-9_]{0,62}$'),
  output jsonb not null default '{}'
    check (jsonb_typeof(output) = 'object' and octet_length(output::text) <= 65536),
  completed_at timestamptz not null default now(),
  primary key (job_id, step)
);

-- Which job types an event type starts. The relay reads it.
create table jobs.subscriptions (
  event_type text not null
    check (event_type ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$' and length(event_type) <= 100),
  job_type text not null check (job_type ~ '^[a-z][a-z0-9_.:-]{0,63}$'),
  primary key (event_type, job_type)
);

-- RLS on, no policies, no grants: only postgres (the owner) reads these.
alter table jobs.steps enable row level security;
alter table jobs.subscriptions enable row level security;

-- Nothing in pgmq, or in jobs, is for the API roles. Revoked after the queues
-- exist, so their tables are covered, and checked in tests/rls_coverage.test.sql.
revoke execute on all functions in schema pgmq from public, anon, authenticated, service_role;
revoke all on all tables in schema pgmq from public, anon, authenticated, service_role;
revoke all on all sequences in schema pgmq from public, anon, authenticated, service_role;
revoke all on all tables in schema jobs from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Helpers (postgres only; reached through the security definer API below)
-- ---------------------------------------------------------------------------

-- Moves a job message to the dead-letter queue. The caller archives or removes
-- the original in the same transaction.
create function jobs.dead_letter(p_message jsonb, p_error text, p_attempts integer, p_reason text)
returns void
language plpgsql volatile
set search_path = ''
as $$
begin
  perform pgmq.send('jobs_dead', jsonb_build_object(
    'job', p_message,
    'error', left(coalesce(p_error, ''), 2000),
    'attempts', p_attempts,
    'reason', p_reason,
    'failed_at', clock_timestamp()
  ));
end
$$;

-- Puts a dead job back on the queue with a fresh read count. Its checkpoints
-- stay, so the steps that finished are not run again. Run it by hand, as
-- postgres, after the cause is fixed:
--   select jobs.requeue_dead(<msg_id from pgmq.q_jobs_dead>);
create function jobs.requeue_dead(p_msg_id bigint) returns text
language plpgsql volatile
set search_path = ''
as $$
declare
  v_dead record;
begin
  select * into v_dead from pgmq.q_jobs_dead where msg_id = p_msg_id for update;
  if not found then
    raise exception 'no dead job with that message id' using errcode = 'P0002';
  end if;
  perform pgmq.send('jobs', v_dead.message -> 'job');
  perform pgmq.archive('jobs_dead', p_msg_id);
  return v_dead.message -> 'job' ->> 'job_id';
end
$$;

-- Daily clean-up, run by pg_cron. Archived jobs and archived dead letters older
-- than p_keep go, then the checkpoints of jobs that are nowhere in the queues
-- any more (so a job waiting in the dead-letter queue keeps its checkpoints).
-- cron.job_run_details is trimmed to 7 days.
create function jobs.purge(p_keep interval default '14 days') returns void
language plpgsql volatile
set search_path = ''
as $$
begin
  delete from pgmq.a_jobs where archived_at < now() - p_keep;
  delete from pgmq.a_jobs_dead where archived_at < now() - p_keep;
  with live as (
    select message ->> 'job_id' as job_id from pgmq.q_jobs
    union
    select message -> 'job' ->> 'job_id' from pgmq.q_jobs_dead
    union
    select message ->> 'job_id' from pgmq.a_jobs
  )
  delete from jobs.steps s
  where s.completed_at < now() - p_keep
    and not exists (select 1 from live l where l.job_id = s.job_id);
  delete from cron.job_run_details where end_time < now() - interval '7 days';
end
$$;

-- ---------------------------------------------------------------------------
-- Worker API (service_role only)
-- ---------------------------------------------------------------------------
-- Each function is security definer with an empty search_path, has no execute
-- for public, anon or authenticated, and checks the caller itself, so a stray
-- grant later still gets 42501. Whatever number the caller passes is clamped.

-- Puts a job on the queue without an event (tests, one-off work, the staging
-- smoke test). Returns its job_ id. The message shape is the one the relay uses.
create function public.job_enqueue(
  p_type text,
  p_payload jsonb default '{}',
  p_delay_seconds integer default 0
) returns text
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_delay integer := least(greatest(coalesce(p_delay_seconds, 0), 0), 3600);
  v_id text := app.new_id('job');
begin
  if app.current_db_role() not in ('service_role', 'postgres') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_type is null or p_type !~ '^[a-z][a-z0-9_.:-]{0,63}$' then
    raise exception 'invalid job type' using errcode = '22023';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or octet_length(p_payload::text) > 65536 then
    raise exception 'payload must be a JSON object up to 64 KiB' using errcode = '22023';
  end if;
  perform pgmq.send(
    'jobs',
    jsonb_build_object('v', 1, 'job_id', v_id, 'type', p_type, 'payload', p_payload, 'event', null),
    v_delay
  );
  return v_id;
end
$$;

-- Hands out up to p_limit jobs that are due, each hidden from other workers for
-- p_visibility_seconds. attempt is how many times the job has been handed out,
-- this time included. completed_steps is {step: output} for the checkpoints.
--
-- A job handed out more than p_max_attempts times means the worker died every
-- time. It goes to the dead-letter queue (reason 'crashed') and is also
-- returned, marked crashed, so the worker can log it. A crashed row is not to
-- be run or acknowledged: attempt is the last one that ran, payload and event
-- are null and completed_steps is empty. Crashed rows don't count towards
-- p_limit. One call reads at most 100 messages; the rest stay due.
create function public.job_claim(
  p_limit integer default 5,
  p_visibility_seconds integer default 120,
  p_max_attempts integer default 5
) returns table (
  msg_id bigint,
  attempt integer,
  job_id text,
  type text,
  payload jsonb,
  event jsonb,
  completed_steps jsonb,
  crashed boolean
)
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 5), 1), 50);
  v_vt integer := least(greatest(coalesce(p_visibility_seconds, 120), 30), 900);
  v_max integer := least(greatest(coalesce(p_max_attempts, 5), 1), 10);
  v_msg record;
  v_read_cap constant integer := 100;  -- messages read in one call
  v_read integer := 0;
  v_healthy integer := 0;
  v_batch integer;
begin
  if app.current_db_role() not in ('service_role', 'postgres') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  while v_healthy < v_limit and v_read < v_read_cap loop
    v_batch := 0;
    -- Never read more than can still be returned: a read hides the message.
    for v_msg in select * from pgmq.read('jobs', v_vt, least(v_limit - v_healthy, v_read_cap - v_read)) loop
      v_batch := v_batch + 1;
      -- The OUT columns keep their values between rows: set every one, both ways.
      msg_id := v_msg.msg_id;
      job_id := v_msg.message ->> 'job_id';
      type := v_msg.message ->> 'type';
      crashed := v_msg.read_ct > v_max;
      if crashed then
        perform jobs.dead_letter(
          v_msg.message,
          'worker did not finish after ' || v_max || ' attempts',
          v_msg.read_ct - 1,
          'crashed'
        );
        perform pgmq.archive('jobs', v_msg.msg_id);
        attempt := v_msg.read_ct - 1;
        payload := null;
        event := null;
        completed_steps := '{}';
      else
        v_healthy := v_healthy + 1;
        attempt := v_msg.read_ct;
        payload := v_msg.message -> 'payload';
        event := nullif(v_msg.message -> 'event', 'null'::jsonb);
        completed_steps := coalesce(
          (select jsonb_object_agg(s.step, s.output) from jobs.steps s where s.job_id = v_msg.message ->> 'job_id'),
          '{}'
        );
      end if;
      return next;
    end loop;
    exit when v_batch = 0;
    v_read := v_read + v_batch;
  end loop;
end
$$;

-- Records that a step finished, with its output. Idempotent: the first
-- checkpoint for a (job, step) wins. A step that has side effects must be safe
-- to run twice, because the worker can die between the effect and this call.
create function public.job_complete_step(
  p_job_id text,
  p_step text,
  p_output jsonb default '{}'
) returns void
language plpgsql volatile security definer
set search_path = ''
as $$
begin
  if app.current_db_role() not in ('service_role', 'postgres') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into jobs.steps (job_id, step, output)
  values (p_job_id, p_step, coalesce(p_output, '{}'))
  on conflict (job_id, step) do nothing;
end
$$;

-- The job finished: archive its message (kept for a while, then purged).
create function public.job_succeed(p_msg_id bigint) returns void
language plpgsql volatile security definer
set search_path = ''
as $$
begin
  if app.current_db_role() not in ('service_role', 'postgres') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform pgmq.archive('jobs', p_msg_id);
end
$$;

-- The job failed. With p_give_up the message moves to the dead-letter queue
-- with its reason, and the original is archived, in one transaction.
-- Otherwise it is hidden for p_retry_in_seconds and comes back with its read
-- count kept. The retry policy (how many attempts, how long to wait) is the
-- worker's; this function clamps and records it. Returns 'dead', 'retrying' or
-- 'missing' (no such message, for example one an earlier ack already archived).
create function public.job_fail(
  p_msg_id bigint,
  p_error text,
  p_retry_in_seconds integer,
  p_give_up boolean default false,
  p_reason text default 'failed'
) returns text
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_retry integer := least(greatest(coalesce(p_retry_in_seconds, 30), 1), 3600);
  v_error text := left(coalesce(p_error, ''), 2000);
  v_row record;
begin
  if app.current_db_role() not in ('service_role', 'postgres') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_reason is null or p_reason not in ('failed', 'permanent', 'unknown_type', 'invalid', 'crashed') then
    raise exception 'invalid reason' using errcode = '22023';
  end if;
  select * into v_row from pgmq.q_jobs where msg_id = p_msg_id for update;
  if not found then
    return 'missing';
  end if;
  if coalesce(p_give_up, false) then
    perform jobs.dead_letter(v_row.message, v_error, v_row.read_ct, p_reason);
    perform pgmq.archive('jobs', p_msg_id);
    return 'dead';
  end if;
  perform pgmq.set_vt('jobs', p_msg_id, v_retry);
  return 'retrying';
end
$$;

revoke execute on function
  public.job_enqueue(text, jsonb, integer),
  public.job_claim(integer, integer, integer),
  public.job_complete_step(text, text, jsonb),
  public.job_succeed(bigint),
  public.job_fail(bigint, text, integer, boolean, text)
from public, anon, authenticated;
grant execute on function
  public.job_enqueue(text, jsonb, integer),
  public.job_claim(integer, integer, integer),
  public.job_complete_step(text, text, jsonb),
  public.job_succeed(bigint),
  public.job_fail(bigint, text, integer, boolean, text)
to service_role;

-- The helpers above are for postgres alone (no usage on `jobs` for anyone else,
-- and no execute either, whatever the default privileges say).
revoke execute on all functions in schema jobs from public, anon, authenticated, service_role;
