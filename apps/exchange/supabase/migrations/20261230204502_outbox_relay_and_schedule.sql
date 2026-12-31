-- Nx Exchange foundation, part 6: the outbox relay and the schedule
-- (NXGP-23, spec §13 module rules, §14).
--
-- The relay turns pending domain events into jobs: for each event it sends one
-- message per matching subscription to the `jobs` queue and marks the event
-- published, in one transaction. pg_cron runs it every 30 seconds, and kicks
-- the worker only when a job is due.
--
-- The kick goes to the `jobs-kick` Edge Function, never to the app. The
-- database holds only the function's URL and a signing key (both in Vault) and
-- sends a signature that expires after two minutes. Any credential the app's
-- host needs for automation lives in the Edge Function's secrets, not here,
-- because pg_net's request queue can be read by every role that can log in.

-- ---------------------------------------------------------------------------
-- Relay
-- ---------------------------------------------------------------------------

-- Publishes up to p_limit due events (1..500) and returns how many it published.
-- One begin/exception block per event is a savepoint: a failing event is
-- recorded and backed off, and never blocks the others. Backoff is 30 seconds
-- doubled per attempt, up to an hour; the tenth failed attempt makes the event
-- 'dead' (jobs.retry_event puts it back). An event with no subscriber is
-- published with no message. Events in any other status, 'processing' too, are
-- never touched: this relay does not use it, because the hand-off is one
-- transaction. skip locked lets two relays run side by side.
create function jobs.relay_outbox(p_limit integer default 100) returns integer
language plpgsql volatile
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 500);
  v_event record;
  v_sub record;
  v_published integer := 0;
  v_attempts integer;
begin
  for v_event in
    select * from public.domain_events
    where status = 'pending' and available_at <= now()
    order by occurred_at, id
    limit v_limit
    for update skip locked
  loop
    begin
      for v_sub in
        select job_type from jobs.subscriptions where event_type = v_event.type order by job_type
      loop
        perform pgmq.send('jobs', jsonb_build_object(
          'v', 1,
          'job_id', app.new_id('job'),
          'type', v_sub.job_type,
          'payload', v_event.payload,
          'event', jsonb_build_object(
            'id', v_event.id,
            'type', v_event.type,
            'org_id', v_event.org_id,
            'subject_type', v_event.subject_type,
            'subject_id', v_event.subject_id,
            'occurred_at', v_event.occurred_at
          )
        ));
      end loop;
      update public.domain_events
      set status = 'published', published_at = now(), attempts = attempts + 1, last_attempt_at = now()
      where id = v_event.id;
      v_published := v_published + 1;
    exception when others then
      v_attempts := v_event.attempts + 1;
      update public.domain_events
      set attempts = v_attempts,
          last_attempt_at = now(),
          last_error = left(sqlerrm, 2000),
          available_at = now() + least(interval '30 seconds' * power(2, v_attempts - 1), interval '1 hour'),
          status = case when v_attempts >= 10 then 'dead'::public.event_status else status end
      where id = v_event.id;
    end;
  end loop;
  return v_published;
end
$$;

-- The relay for the worker to call, so a kick publishes fresh events first.
create function public.job_relay_outbox(p_limit integer default 100) returns integer
language plpgsql volatile security definer
set search_path = ''
as $$
begin
  if app.current_db_role() not in ('service_role', 'postgres') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return jobs.relay_outbox(p_limit);
end
$$;

revoke execute on function public.job_relay_outbox(integer) from public, anon, authenticated;
grant execute on function public.job_relay_outbox(integer) to service_role;

-- Puts a dead event back to pending, due now, with a fresh budget of 10
-- attempts (attempts goes back to 0). Its last_error stays until the next
-- attempt. Run it by hand, as postgres, after the cause is fixed.
create function jobs.retry_event(p_event_id text) returns void
language plpgsql volatile
set search_path = ''
as $$
begin
  update public.domain_events
  set status = 'pending', available_at = now(), attempts = 0
  where id = p_event_id and status = 'dead';
  if not found then
    raise exception 'no dead event with that id' using errcode = 'P0002';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Kick
-- ---------------------------------------------------------------------------

-- Asks the jobs-kick Edge Function to run the worker. Vault holds two secrets,
-- `jobs_kick_url` and `jobs_kick_secret`; without both, nothing is sent and the
-- function returns false (local, CI, an unconfigured environment). The request
-- carries a timestamp and an HMAC-SHA256 of 'v1:jobs-kick:<timestamp>' under the
-- kick secret, which the function accepts for two minutes. The secret itself is
-- never in the request.
create function jobs.kick_worker() returns boolean
language plpgsql volatile
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
  v_ts text := extract(epoch from now())::bigint::text;
  v_sig text;
begin
  -- Trimmed, as the Edge Function and the worker trim theirs: a pasted newline
  -- would otherwise change the key and every kick would get 401.
  select btrim(decrypted_secret, E' \t\r\n') into v_url from vault.decrypted_secrets where name = 'jobs_kick_url';
  select btrim(decrypted_secret, E' \t\r\n') into v_secret from vault.decrypted_secrets where name = 'jobs_kick_secret';
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    return false;
  end if;
  v_sig := encode(extensions.hmac('v1:jobs-kick:' || v_ts, v_secret, 'sha256'), 'hex');
  perform net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-nxgp-jobs-timestamp', v_ts,
      'x-nxgp-jobs-signature', v_sig
    ),
    -- Timeouts nest: the worker has an 8 s budget and claims nothing new in
    -- its last 3 s, the kicker gives up on it after 10 s, and this waits 15 s.
    -- A step already running can overrun the budget, so the kicker may answer
    -- 504; that is benign if later ticks drain the queue.
    timeout_milliseconds := 15000
  );
  return true;
end
$$;

-- What pg_cron runs every 30 seconds: publish due events, then kick the worker
-- if a job is due. An idle system makes no HTTP calls.
create function jobs.tick() returns void
language plpgsql volatile
set search_path = ''
as $$
begin
  perform jobs.relay_outbox(100);
  if exists (select 1 from pgmq.q_jobs where vt <= clock_timestamp()) then
    -- A kick that fails (an unusable URL in Vault, say) must not roll back the
    -- relay above. sqlstate only: the error message could hold the URL.
    begin
      perform jobs.kick_worker();
    exception when others then
      raise warning 'jobs.tick: kick failed (%)', sqlstate;
    end;
  end if;
end
$$;

-- Nobody but postgres runs the helpers (the same revoke as the last migration,
-- for the functions added here).
revoke execute on all functions in schema jobs from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Subscriptions and schedule
-- ---------------------------------------------------------------------------

-- The sample job: a read-only digest of a new organization.
insert into jobs.subscriptions (event_type, job_type) values ('organization.created', 'sample.organization_digest');

-- The commands hold no secrets, only function calls. A fresh environment gets
-- the schedule from migrations alone; pg_cron runs both as postgres.
select cron.schedule('nxgp-jobs-tick', '30 seconds', 'select jobs.tick()');
select cron.schedule('nxgp-jobs-maintenance', '17 3 * * *', 'select jobs.purge()');
