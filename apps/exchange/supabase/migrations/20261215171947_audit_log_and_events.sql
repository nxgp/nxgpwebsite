-- Nx Exchange foundation, part 3: the audit log and the domain events outbox
-- (NXGP-23, spec §13 module rules, §14, §16).
--
-- audit_log is append-only and written by a row trigger plus write_audit_entry().
-- domain_events is the outbox: app.emit_event() writes a row inside the same
-- transaction as the change, and a relay (a later PR) publishes it. Neither
-- table is writable through the Data API. The triggers that attach the audit
-- log to the identity tables, and the service functions that emit events, are
-- in the next migration.

-- ---------------------------------------------------------------------------
-- Who is acting
-- ---------------------------------------------------------------------------

-- The role the statement runs as: the one PostgREST or `set role` switched to,
-- else the connection's own role. Inside a security definer function this is
-- still the caller's role, which is what an audit entry needs.
create function app.current_db_role() returns text
language sql stable
set search_path = ''
as $$
  select coalesce(nullif(current_setting('role', true), 'none'), session_user::text)
$$;

-- Checked in order:
--   1. a signed-in, linked user is always ('user', 'usr_...'), so a user can't pose as a job;
--   2. an authenticated session with no linked user is ('system', 'unlinked-session'),
--      and anon is ('system', 'anonymous');
--   3. any other role is a job: the name in the `app.job` setting, else in the
--      `x-nxgp-job` request header, else the role's own name.
create function app.current_actor(out actor_type text, out actor_id text)
language plpgsql stable
set search_path = ''
as $$
declare
  v_user text := app.current_user_id();
  v_role text := app.current_db_role();
  v_job text;
begin
  if v_user is not null then
    actor_type := 'user';
    actor_id := v_user;
    return;
  end if;
  actor_type := 'system';
  if v_role = 'authenticated' then
    actor_id := 'unlinked-session';
    return;
  end if;
  if v_role = 'anon' then
    actor_id := 'anonymous';
    return;
  end if;
  v_job := coalesce(
    nullif(current_setting('app.job', true), ''),
    nullif(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-nxgp-job', '')
  );
  if v_job is not null and v_job !~ '^[a-z][a-z0-9_.:-]{0,63}$' then
    raise exception 'invalid job name' using errcode = '22023';
  end if;
  actor_id := coalesce(v_job, v_role);
end
$$;

grant execute on function app.current_db_role(), app.current_actor() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- audit_log
-- ---------------------------------------------------------------------------

create table public.audit_log (
  id text primary key default app.new_id('aud')
    check (id ~ '^aud_[0-9A-HJKMNP-TV-Z]{26}$'),
  at timestamptz not null default now(),
  -- Rows written in one transaction share a tx_id, with the domain event.
  tx_id bigint not null default (pg_current_xact_id()::text::bigint),
  source text not null check (source in ('row', 'app')),  -- row trigger | write_audit_entry()
  actor_type text not null check (actor_type in ('user', 'system')),
  actor_id text not null,
  auth_uid uuid,                                           -- auth.uid() at write time
  db_role text not null,
  -- No foreign key: entries outlive the organization they describe.
  org_id text check (org_id ~ '^org_[0-9A-HJKMNP-TV-Z]{26}$'),
  action text not null
    check (action ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$' and length(action) <= 100),
  subject_type text check (subject_type ~ '^[a-z][a-z0-9_]{0,62}$'),
  subject_id text check (length(subject_id) between 1 and 200),
  before jsonb,
  after jsonb,
  metadata jsonb not null default '{}' check (jsonb_typeof(metadata) = 'object'),
  check ((subject_type is null) = (subject_id is null)),
  check (actor_type <> 'user' or actor_id ~ '^usr_[0-9A-HJKMNP-TV-Z]{26}$'),
  check (actor_type <> 'system' or actor_id ~ '^[a-z][a-z0-9_.:-]{0,63}$'),
  check (case source
           when 'row' then subject_id is not null and (before is not null or after is not null)
           else before is null and after is null
         end)
);
create index audit_log_org_at_idx on public.audit_log (org_id, at desc) where org_id is not null;
create index audit_log_subject_idx on public.audit_log (subject_type, subject_id);
create index audit_log_tx_idx on public.audit_log (tx_id);

alter table public.audit_log enable row level security;
revoke all on public.audit_log from public, anon, authenticated, service_role;
grant select on public.audit_log to authenticated, service_role;

-- Members read their organization's entries. Entries with no org_id (the
-- users table, server-side jobs) are not readable through the API.
create policy audit_log_select_member on public.audit_log
  for select to authenticated
  using (org_id is not null and app.is_org_member(org_id));

-- Append-only for everyone, the owner included. Statement level, so it fires
-- even when no row matches.
create function app.refuse_audit_change() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_log is append-only' using errcode = '42501';
end
$$;

create trigger audit_log_append_only before update or delete or truncate on public.audit_log
  for each statement execute function app.refuse_audit_change();

-- Row trigger for the audit log. A row change becomes the action
-- '<table>.<insert|update|delete>' about subject (<table>, row id). The
-- organization comes from the column named in the trigger's first argument;
-- with no argument the entry has no org_id. Attach it to every new table:
--   create trigger <table>_audit after insert or update or delete on public.<table>
--     for each row execute function app.audit_row_change('<org column>');
create function app.audit_row_change() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_before jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_after jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_row jsonb := coalesce(v_after, v_before);
  v_actor record;
begin
  -- An update that changes only updated_at isn't a change.
  if tg_op = 'UPDATE' and v_before - 'updated_at' = v_after - 'updated_at' then
    return null;
  end if;
  select * into v_actor from app.current_actor();
  insert into public.audit_log (source, actor_type, actor_id, auth_uid, db_role, org_id,
                                action, subject_type, subject_id, before, after)
  values ('row', v_actor.actor_type, v_actor.actor_id, (select auth.uid()), app.current_db_role(),
          case when tg_nargs > 0 then v_row ->> tg_argv[0] end,
          tg_table_name || '.' || lower(tg_op), tg_table_name, v_row ->> 'id', v_before, v_after);
  return null;
end
$$;

-- ---------------------------------------------------------------------------
-- domain_events (the outbox)
-- ---------------------------------------------------------------------------

create type public.event_status as enum ('pending', 'processing', 'published', 'dead');

create table public.domain_events (
  id text primary key default app.new_id('evt')
    check (id ~ '^evt_[0-9A-HJKMNP-TV-Z]{26}$'),
  type text not null
    check (type ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$' and length(type) <= 100),
  version smallint not null default 1 check (version >= 1),
  org_id text check (org_id ~ '^org_[0-9A-HJKMNP-TV-Z]{26}$'),
  subject_type text not null check (subject_type ~ '^[a-z][a-z0-9_]{0,62}$'),
  subject_id text not null check (length(subject_id) between 1 and 200),
  payload jsonb not null default '{}' check (jsonb_typeof(payload) = 'object'),
  actor_type text not null check (actor_type in ('user', 'system')),
  actor_id text not null,
  tx_id bigint not null default (pg_current_xact_id()::text::bigint),
  occurred_at timestamptz not null default now(),
  -- The relay's columns (a later PR). Only these ever change.
  status public.event_status not null default 'pending',
  attempts integer not null default 0 check (attempts >= 0),
  available_at timestamptz not null default now(),         -- next attempt not before
  last_attempt_at timestamptz,
  published_at timestamptz,
  last_error text check (length(last_error) <= 2000),
  check (actor_type <> 'user' or actor_id ~ '^usr_[0-9A-HJKMNP-TV-Z]{26}$'),
  check (actor_type <> 'system' or actor_id ~ '^[a-z][a-z0-9_.:-]{0,63}$'),
  check ((status = 'published') = (published_at is not null))
);
create index domain_events_pending_idx on public.domain_events (available_at) where status = 'pending';
create index domain_events_subject_idx on public.domain_events (subject_type, subject_id);
create index domain_events_tx_idx on public.domain_events (tx_id);

-- RLS on, no policies: users never read events. service_role (the relay) can
-- read them and move the relay columns, nothing else.
alter table public.domain_events enable row level security;
revoke all on public.domain_events from public, anon, authenticated, service_role;
grant select on public.domain_events to service_role;
grant update (status, attempts, available_at, last_attempt_at, published_at, last_error)
  on public.domain_events to service_role;

-- The event itself never changes, even for the owner. Only relay columns move.
create function app.keep_event_immutable() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.id, new.type, new.version, new.org_id, new.subject_type, new.subject_id, new.payload,
      new.actor_type, new.actor_id, new.tx_id, new.occurred_at)
     is distinct from
     (old.id, old.type, old.version, old.org_id, old.subject_type, old.subject_id, old.payload,
      old.actor_type, old.actor_id, old.tx_id, old.occurred_at) then
    raise exception 'domain events are immutable; only relay columns can change' using errcode = '42501';
  end if;
  return new;
end
$$;

create trigger domain_events_immutable before update on public.domain_events
  for each row execute function app.keep_event_immutable();

-- Called inside service functions, so the event commits or rolls back with the
-- change. Security invoker, and nothing grants execute to authenticated, anon
-- or service_role: only postgres-owned security definer functions (and
-- postgres jobs) can emit.
create function app.emit_event(
  p_type text,
  p_subject_type text,
  p_subject_id text,
  p_payload jsonb default '{}',
  p_org_id text default null
) returns text
language plpgsql volatile
set search_path = ''
as $$
declare
  v_actor record;
  v_id text;
begin
  select * into v_actor from app.current_actor();
  insert into public.domain_events (type, org_id, subject_type, subject_id, payload, actor_type, actor_id)
  values (p_type, p_org_id, p_subject_type, p_subject_id, coalesce(p_payload, '{}'),
          v_actor.actor_type, v_actor.actor_id)
  returning id into v_id;
  return v_id;
end
$$;

-- ---------------------------------------------------------------------------
-- write_audit_entry: entries that are not row changes
-- ---------------------------------------------------------------------------

-- The one function in `public` that writes without emitting a domain event
-- (an audit entry is not a business event). A signed-in user can only write as
-- themselves, for organizations they belong to. service_role (jobs) can name a
-- system actor, or an existing user.
create function public.write_audit_entry(
  p_action text,
  p_subject_type text default null,
  p_subject_id text default null,
  p_metadata jsonb default '{}',
  p_org_id text default null,
  p_actor_type text default null,
  p_actor_id text default null
) returns text
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_role text := app.current_db_role();
  v_actor record;
  v_type text;
  v_id text;
  v_new text;
begin
  -- Row-change entries ('<table>.insert|update|delete' about a table's row) come
  -- only from app.audit_row_change(). Refuse any app entry that could pass for
  -- one, for every caller: an action ending in .insert, .update or .delete, an
  -- action that starts with the name of a table in public, or a subject type
  -- that is one. Read from the catalog, so future tables are covered.
  if p_action ~ '\.(insert|update|delete)$'
     or exists (
       select 1 from pg_catalog.pg_class c
       where c.relnamespace = 'public'::regnamespace
         and c.relkind in ('r', 'p')
         and (c.relname = split_part(p_action, '.', 1) or c.relname = p_subject_type)
     ) then
    raise exception 'that action or subject type is reserved for row changes' using errcode = '22023';
  end if;
  select * into v_actor from app.current_actor();
  if (p_actor_type is null) <> (p_actor_id is null) then
    raise exception 'give both actor type and id, or neither' using errcode = '22023';
  end if;
  if v_role = 'authenticated' then
    if v_actor.actor_type <> 'user' then
      raise exception 'not signed in' using errcode = '28000';
    end if;
    if p_actor_type is not null and (p_actor_type, p_actor_id) is distinct from ('user', v_actor.actor_id) then
      raise exception 'the actor must be the signed-in user' using errcode = '42501';
    end if;
    if p_org_id is not null and not app.is_org_member(p_org_id) then
      raise exception 'not a member of that organization' using errcode = '42501';
    end if;
    v_type := 'user';
    v_id := v_actor.actor_id;
  elsif v_role in ('service_role', 'postgres') then
    v_type := coalesce(p_actor_type, v_actor.actor_type);
    v_id := coalesce(p_actor_id, v_actor.actor_id);
    if v_type = 'user' and not exists (select 1 from public.users where id = v_id) then
      raise exception 'unknown user' using errcode = '22023';
    end if;
  else
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_metadata is null or jsonb_typeof(p_metadata) <> 'object' or octet_length(p_metadata::text) > 65536 then
    raise exception 'metadata must be a JSON object up to 64 KiB' using errcode = '22023';
  end if;
  insert into public.audit_log (source, actor_type, actor_id, auth_uid, db_role, org_id,
                                action, subject_type, subject_id, metadata)
  values ('app', v_type, v_id, (select auth.uid()), v_role, p_org_id,
          p_action, p_subject_type, p_subject_id, p_metadata)
  returning id into v_new;
  return v_new;
end
$$;

revoke execute on function public.write_audit_entry(text, text, text, jsonb, text, text, text) from public, anon;
grant execute on function public.write_audit_entry(text, text, text, jsonb, text, text, text) to authenticated, service_role;
