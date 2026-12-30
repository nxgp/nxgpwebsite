-- The schedule and the kick: pg_cron runs jobs.tick() every 30 seconds, and the
-- tick asks the jobs-kick Edge Function to run the worker only when a job is
-- due and Vault has the function's URL and signing key. The request carries a
-- timestamp and an HMAC signature, never the key, and nothing about the app's
-- host. Requests are only queued here, inside this transaction: pg_net's worker
-- can't see them, so nothing is ever sent.
--
-- pg_cron also runs in the background while these tests run. It can't see this
-- transaction's rows, and no assertion here depends on whether it ran.
begin;
create extension if not exists pgtap with schema extensions;
select plan(48);

update public.domain_events set status = 'published', published_at = now(), last_error = null where status = 'pending';
delete from pgmq.q_jobs;
delete from pgmq.q_jobs_dead;
delete from vault.secrets where name in ('jobs_kick_url', 'jobs_kick_secret');

-- ---------------------------------------------------------------------------
-- The cron jobs
-- ---------------------------------------------------------------------------

select results_eq(
  $$ select jobname, schedule, command, username, database = current_database()::text, active
     from cron.job where jobname like 'nxgp-%' order by jobname $$,
  $$ values ('nxgp-jobs-maintenance'::text, '17 3 * * *'::text, 'select jobs.purge()'::text, 'postgres'::text, true, true),
            ('nxgp-jobs-tick'::text, '30 seconds'::text, 'select jobs.tick()'::text, 'postgres'::text, true, true) $$,
  'the tick (every 30 seconds) and the daily maintenance are scheduled, active, in this database, and run as postgres'
);
select is(
  (select count(*) from cron.job where command ~* '(secret|key|token|password|bearer|authorization|https?:)'),
  0::bigint, 'no cron command holds a secret-looking string or a URL'
);
select ok(
  not has_schema_privilege('anon', 'cron', 'USAGE') and not has_schema_privilege('authenticated', 'cron', 'USAGE')
  and not has_schema_privilege('service_role', 'cron', 'USAGE'),
  'no API role has usage on the cron schema'
);
select ok(
  not has_table_privilege('anon', 'vault.decrypted_secrets', 'SELECT')
  and not has_table_privilege('authenticated', 'vault.decrypted_secrets', 'SELECT'),
  'anon and authenticated cannot read decrypted Vault secrets'
);
-- A platform default we can't change: the secret key (service_role) can read
-- Vault through SQL. Recorded here so a change in it shows up.
select ok(
  has_table_privilege('service_role', 'vault.decrypted_secrets', 'SELECT'),
  'platform default: service_role can read decrypted Vault secrets (Supabase grants it; the secret key is as powerful already)'
);

-- ---------------------------------------------------------------------------
-- Signature
-- ---------------------------------------------------------------------------

-- The same vector is checked by the Edge Function's tests (TypeScript), so the
-- two sides can't drift apart.
select is(
  encode(extensions.hmac('v1:jobs-kick:1700000000', 'test-key-0123456789abcdef', 'sha256'), 'hex'),
  'fabe58eb9d165fc914fefe09a96474248c2c495382cb659d8a43803f6e0954e7',
  'HMAC-SHA256 of v1:jobs-kick:<timestamp> under the key matches the shared test vector'
);

-- ---------------------------------------------------------------------------
-- Not configured: nothing is sent
-- ---------------------------------------------------------------------------

select is(jobs.kick_worker(), false, 'with no Vault secrets, kick_worker sends nothing and returns false');
select vault.create_secret('https://jobs-kick.example.test/functions/v1/jobs-kick', 'jobs_kick_url');
select is(jobs.kick_worker(), false, 'with only the URL, kick_worker returns false');
delete from vault.secrets where name in ('jobs_kick_url', 'jobs_kick_secret');
select vault.create_secret('test-key-0123456789abcdef', 'jobs_kick_secret');
select is(jobs.kick_worker(), false, 'with only the key, kick_worker returns false');
select vault.create_secret('https://jobs-kick.example.test/functions/v1/jobs-kick', 'jobs_kick_url');
select vault.update_secret(id, new_secret := '') from vault.secrets where name = 'jobs_kick_secret';
select is(jobs.kick_worker(), false, 'with an empty key, kick_worker returns false');
select vault.update_secret(id, new_secret := E' \r\n') from vault.secrets where name = 'jobs_kick_secret';
select is(jobs.kick_worker(), false, 'with a whitespace-only key, kick_worker returns false');
select vault.update_secret(id, new_secret := 'test-key-0123456789abcdef') from vault.secrets where name = 'jobs_kick_secret';
select vault.update_secret(id, new_secret := '') from vault.secrets where name = 'jobs_kick_url';
select is(jobs.kick_worker(), false, 'with an empty URL, kick_worker returns false');
select is(
  (select count(*) from net.http_request_queue where url like 'https://jobs-kick.example.test/%'), 0::bigint,
  'and none of those calls queued a request'
);
delete from vault.secrets where name in ('jobs_kick_url', 'jobs_kick_secret');

-- tick with a job due but nothing configured: events are relayed, no request
insert into jobs.subscriptions (event_type, job_type) values ('test.tick', 'test.tick_job');
create temp table tick1 as select app.emit_event('test.tick', 'thing', 'thing_1', '{"t":1}') as id;
select lives_ok($$ select jobs.tick() $$, 'jobs.tick runs');
select results_eq(
  $$ select (select status::text from public.domain_events where id = (select id from tick1)),
            (select count(*) from pgmq.q_jobs where message ->> 'type' = 'test.tick_job') $$,
  $$ values ('published'::text, 1::bigint) $$,
  'tick relays a pending event even when the kick is not configured'
);
select is(
  (select count(*) from net.http_request_queue where url like 'https://jobs-kick.example.test/%'), 0::bigint,
  'and, with no Vault secrets, queues no request although a job is due'
);

-- ---------------------------------------------------------------------------
-- Configured: one signed request, only when a job is due
-- ---------------------------------------------------------------------------

select vault.create_secret('https://jobs-kick.example.test/functions/v1/jobs-kick', 'jobs_kick_url');
select vault.create_secret('test-key-0123456789abcdef', 'jobs_kick_secret');

-- idle: nothing due
delete from pgmq.q_jobs;
select public.job_enqueue('test.later', '{}', 600);
select jobs.tick();
select is(
  (select count(*) from net.http_request_queue where url like 'https://jobs-kick.example.test/%'), 0::bigint,
  'with no job due (one is delayed), tick makes no request'
);
delete from pgmq.q_jobs;
select jobs.tick();
select is(
  (select count(*) from net.http_request_queue where url like 'https://jobs-kick.example.test/%'), 0::bigint,
  'with an empty queue, tick makes no request'
);
select public.job_enqueue('test.claimed');
select count(*) as n from public.job_claim(5, 300, 5) \gset
select jobs.tick();
select is(
  (select count(*) from net.http_request_queue where url like 'https://jobs-kick.example.test/%'), 0::bigint,
  'with every job already claimed (hidden by its visibility timeout), tick makes no request'
);

-- work is due
delete from pgmq.q_jobs;
select public.job_enqueue('test.due');
select jobs.tick();
select is(
  (select count(*) from net.http_request_queue where url like 'https://jobs-kick.example.test/%'), 1::bigint,
  'with a job due, tick queues exactly one request'
);
create temp table req as
  select id, method, url, headers, body, timeout_milliseconds
  from net.http_request_queue where url like 'https://jobs-kick.example.test/%';
select results_eq(
  $$ select method::text, url, timeout_milliseconds, convert_from(body, 'UTF8')::jsonb from req $$,
  $$ values ('POST'::text, 'https://jobs-kick.example.test/functions/v1/jobs-kick'::text, 15000, '{}'::jsonb) $$,
  'it is a POST to the Vault URL with an empty JSON body and a 15 second timeout (above the kicker 10 s and the worker 8 s)'
);
select is(
  (select array_agg(k order by k) from (select jsonb_object_keys(headers) k from req) t),
  array['content-type', 'x-nxgp-jobs-signature', 'x-nxgp-jobs-timestamp'],
  'its only headers are content-type, the timestamp and the signature'
);
select ok(
  (select (headers ->> 'x-nxgp-jobs-timestamp') ~ '^[0-9]{10}$'
          and abs((headers ->> 'x-nxgp-jobs-timestamp')::bigint - extract(epoch from now())::bigint) <= 120
   from req),
  'the timestamp is epoch seconds, within two minutes of now'
);
select is(
  (select headers ->> 'x-nxgp-jobs-signature' from req),
  (select encode(extensions.hmac('v1:jobs-kick:' || (headers ->> 'x-nxgp-jobs-timestamp'), 'test-key-0123456789abcdef', 'sha256'), 'hex') from req),
  'the signature is the HMAC-SHA256 of v1:jobs-kick:<its timestamp> under the Vault key'
);
select ok(
  (select headers ->> 'x-nxgp-jobs-signature' ~ '^[0-9a-f]{64}$' from req),
  'and is 64 lowercase hex characters'
);
select is(
  (select (headers ->> 'x-nxgp-jobs-signature') = encode(extensions.hmac('v1:jobs-kick:' || ((headers ->> 'x-nxgp-jobs-timestamp')::bigint + 1)::text, 'test-key-0123456789abcdef', 'sha256'), 'hex') from req),
  false, 'and does not verify for a different timestamp'
);
select ok(
  (select headers ? 'x-vercel-protection-bypass' from req) is false
  and (select not exists (select 1 from jsonb_object_keys(headers) k where k ilike '%bypass%' or k ilike '%vercel%') from req),
  'the request has no bypass or Vercel header'
);
select is(
  (select count(*) from req where req::text ilike '%test-key-0123456789abcdef%'), 0::bigint,
  'the raw key appears nowhere in the queued request (URL, headers or body)'
);
select is(
  (select count(*) from req where req::text ilike '%bypass%' or req::text ilike '%vercel%'), 0::bigint,
  'and nothing in it mentions a bypass or Vercel'
);

-- tick does both jobs in one call
create temp table tick2 as select app.emit_event('test.tick', 'thing', 'thing_2') as id;
delete from pgmq.q_jobs;
delete from net.http_request_queue where url like 'https://jobs-kick.example.test/%';
select jobs.tick();
select results_eq(
  $$ select (select status::text from public.domain_events where id = (select id from tick2)),
            (select count(*) from net.http_request_queue where url like 'https://jobs-kick.example.test/%') $$,
  $$ values ('published'::text, 1::bigint) $$,
  'a new event is relayed and, because that makes a job due, the worker is kicked in the same tick'
);

-- kick_worker on its own
delete from net.http_request_queue where url like 'https://jobs-kick.example.test/%';
select is(jobs.kick_worker(), true, 'kick_worker returns true when it queued a request');
select is(
  (select count(*) from net.http_request_queue where url like 'https://jobs-kick.example.test/%'), 1::bigint,
  'and queued one'
);

-- a pasted newline in either Vault value is trimmed off
delete from net.http_request_queue where url like 'https://jobs-kick.example.test/%';
select vault.update_secret(id, new_secret := E'https://jobs-kick.example.test/functions/v1/jobs-kick\n') from vault.secrets where name = 'jobs_kick_url';
select vault.update_secret(id, new_secret := E'test-key-0123456789abcdef\r\n') from vault.secrets where name = 'jobs_kick_secret';
select jobs.kick_worker();
select ok(
  (select url = 'https://jobs-kick.example.test/functions/v1/jobs-kick'
          and headers ->> 'x-nxgp-jobs-signature' = encode(extensions.hmac('v1:jobs-kick:' || (headers ->> 'x-nxgp-jobs-timestamp'), 'test-key-0123456789abcdef', 'sha256'), 'hex')
   from net.http_request_queue where url like 'https://jobs-kick.example.test/%'),
  'surrounding newlines are trimmed from the URL and from the key it signs with'
);

-- ---------------------------------------------------------------------------
-- The maintenance job
-- ---------------------------------------------------------------------------

select lives_ok($$ select jobs.purge() $$, 'the daily maintenance command runs');
select lives_ok($$ select jobs.tick() $$, 'the tick command runs');

-- ---------------------------------------------------------------------------
-- Who can reach what
-- ---------------------------------------------------------------------------

set local role service_role;
select throws_ok($$ select jobs.tick() $$, '42501', null, 'service_role cannot call tick');
select throws_ok($$ select jobs.kick_worker() $$, '42501', null, 'service_role cannot call kick_worker');
select throws_ok($$ select cron.schedule('x', '1 second', 'select 1') $$, '42501', null, 'service_role cannot schedule a cron job');
select throws_ok($$ select * from cron.job $$, '42501', null, 'service_role cannot read the cron jobs');
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';
select throws_ok($$ select jobs.tick() $$, '42501', null, 'authenticated cannot call tick');
select throws_ok($$ select cron.schedule('x', '1 second', 'select 1') $$, '42501', null, 'authenticated cannot schedule a cron job');
select throws_ok($$ select * from vault.decrypted_secrets $$, '42501', null, 'authenticated cannot read Vault');
reset role;
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select throws_ok($$ select jobs.tick() $$, '42501', null, 'anon cannot call tick');
select throws_ok($$ select cron.schedule('x', '1 second', 'select 1') $$, '42501', null, 'anon cannot schedule a cron job');
select throws_ok($$ select * from vault.decrypted_secrets $$, '42501', null, 'anon cannot read Vault');
reset role;

-- ---------------------------------------------------------------------------
-- A kick that fails doesn't undo the relay
-- ---------------------------------------------------------------------------

-- Last, because it replaces kick_worker (rolled back with everything else).
create or replace function jobs.kick_worker() returns boolean
language plpgsql volatile
set search_path = ''
as $$
begin
  raise exception 'kick is broken';
end
$$;
select throws_ok($$ select jobs.kick_worker() $$, 'P0001', 'kick is broken', 'kick_worker now raises');
delete from pgmq.q_jobs;
create temp table tick3 as select app.emit_event('test.tick', 'thing', 'thing_3') as id;
select lives_ok($$ select jobs.tick() $$, 'tick does not raise when the kick does');
select results_eq(
  $$ select (select status::text from public.domain_events where id = (select id from tick3)),
            (select count(*) from pgmq.q_jobs where vt <= clock_timestamp()) $$,
  $$ values ('published'::text, 1::bigint) $$,
  'and the event is still published, with its job due'
);

select * from finish();
rollback;
