-- Nx Exchange accounts, part 1: account types and sign-up linking (NXGP-21
-- slice 1, spec §14 "Identity and orgs", §16).
--
-- Account types say which front door a person uses: developer, client,
-- publisher or staff. They grant no data access: every tenant policy keeps
-- using memberships only. complete_sign_up() links the signed-in Supabase Auth
-- account to a users row and records a self-serve type (developer or client);
-- publisher and staff come only from invitations (a later slice).

create type public.account_type as enum ('developer', 'client', 'publisher', 'staff');

-- ---------------------------------------------------------------------------
-- user_account_types: which front doors a user has. Many per user, but
-- complete_sign_up() keeps developer and client exclusive. That rule lives in
-- the function, not in a constraint, so allowing both later is a function
-- change with no data migration.
-- ---------------------------------------------------------------------------

create table public.user_account_types (
  id text primary key default app.new_id('uat')
    check (id ~ '^uat_[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null references public.users (id) on delete cascade,
  account_type public.account_type not null,
  source text not null check (source in ('self_serve', 'invitation')),
  created_at timestamptz not null default now(),
  unique (user_id, account_type)
);
alter table public.user_account_types enable row level security;

-- Read your own rows. Signed-in users get no write grants; they write only
-- through the functions below. service_role keeps Supabase's default table
-- access, as for users, organizations and memberships.
grant select on public.user_account_types to authenticated;
create policy user_account_types_select_self on public.user_account_types
  for select to authenticated
  using (user_id = (select app.current_user_id()));

-- No org column, so the entries have no org_id and are not readable through
-- the API (same as users).
create trigger user_account_types_audit after insert or update or delete on public.user_account_types
  for each row execute function app.audit_row_change();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- The caller's authentication assurance level from the Auth JWT: 'aal2' once
-- they have passed MFA, else 'aal1'.
create function app.current_aal() returns text
language sql stable
set search_path = ''
as $$
  select coalesce((select auth.jwt()) ->> 'aal', 'aal1')
$$;

create function app.has_account_type(p_type public.account_type) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.user_account_types
    where user_id = app.current_user_id() and account_type = p_type
  )
$$;

-- Staff = the staff type + membership of an nxgp organization + MFA verified
-- (aal2) + no OAuth identity on the Auth account. All four, every time, so an
-- OAuth identity linked later switches staff access off.
create function app.is_staff() returns boolean
language sql stable security definer
set search_path = ''
as $$
  select app.current_aal() = 'aal2'
    and app.has_account_type('staff')
    and exists (
      select 1
      from public.memberships m
      join public.organizations o on o.id = m.org_id
      where m.user_id = app.current_user_id() and o.kind = 'nxgp'
    )
    and not exists (
      select 1 from auth.identities i
      where i.user_id = (select auth.uid()) and i.provider <> 'email'
    )
$$;

grant execute on function
  app.current_aal(),
  app.has_account_type(public.account_type),
  app.is_staff()
to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Service function
-- ---------------------------------------------------------------------------

-- Link the signed-in Auth account to a users row and record a self-serve
-- account type. Idempotent: asking again for the type already held changes
-- nothing, writes nothing and emits nothing.
--
-- SQLSTATEs (the service layer maps them): 28000 not signed in; 22023 no type
-- given; 42501 not allowed (invitation-only type, email not verified, a
-- sign-in method the type doesn't allow, staff holding another type); 23505
-- conflict (the other self-serve type is held, or the email belongs to another
-- account).
--
-- Sign-in methods per type, checked against every identity on the Auth
-- account: developer = email link or GitHub; client = email link, Google or
-- Microsoft (provider id 'azure').
create function public.complete_sign_up(
  p_account_type public.account_type,
  p_name text default null
) returns public.users
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_auth uuid := auth.uid();
  v_email text;
  v_confirmed timestamptz;
  v_providers text[];
  v_allowed text[];
  v_name text;
  v_user public.users;
  v_held public.account_type[];
  v_changed boolean := false;
begin
  if v_auth is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if p_account_type is null then
    raise exception 'account type is required' using errcode = '22023';
  end if;

  select u.email, u.email_confirmed_at into v_email, v_confirmed
  from auth.users u where u.id = v_auth;
  if not found or v_email is null or v_confirmed is null then
    raise exception 'email not verified' using errcode = '42501';
  end if;

  if p_account_type not in ('developer', 'client') then
    raise exception 'this account type is by invitation only' using errcode = '42501';
  end if;

  -- Every identity on the account must be allowed for the requested type, and
  -- an account with no identities is refused.
  v_providers := array(select i.provider from auth.identities i where i.user_id = v_auth);
  v_allowed := case p_account_type
    when 'developer' then array['email', 'github']
    else array['email', 'google', 'azure']
  end;
  if cardinality(v_providers) = 0
     or exists (select 1 from unnest(v_providers) as p(provider) where p.provider <> all (v_allowed)) then
    raise exception 'sign-in method not allowed for this account type' using errcode = '42501';
  end if;

  -- Strip, cap at 200 code points, strip again (a cut can leave a space at the
  -- end), null if empty. Whitespace is Postgres [[:space:]]. Never rejects.
  v_name := regexp_replace(coalesce(p_name, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  v_name := regexp_replace(left(v_name, 200), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  v_name := nullif(v_name, '');

  -- Find or create the users row, locked so two calls can't race on the types.
  -- A row already linked keeps its name: only linking sets one.
  select * into v_user from public.users where auth_user_id = v_auth for update;
  if not found then
    select * into v_user from public.users where lower(email) = lower(v_email) for update;
    if found then
      if v_user.auth_user_id is not null then
        raise exception 'that email belongs to another account' using errcode = '23505';
      end if;
      update public.users set auth_user_id = v_auth, name = coalesce(name, v_name)
      where id = v_user.id returning * into v_user;
    else
      begin
        insert into public.users (auth_user_id, email, name)
        values (v_auth, lower(v_email), v_name) returning * into v_user;
      exception when unique_violation then
        raise exception 'account already exists' using errcode = '23505';
      end;
    end if;
    v_changed := true;
  end if;

  select coalesce(array_agg(t.account_type), '{}') into v_held
  from public.user_account_types t where t.user_id = v_user.id;

  if p_account_type = any (v_held) then
    null; -- already held: nothing to add
  elsif v_held && array['developer', 'client']::public.account_type[] then
    raise exception 'a different account type is already set' using errcode = '23505';
  elsif 'staff' = any (v_held) then
    raise exception 'staff accounts cannot hold another account type' using errcode = '42501';
  else
    insert into public.user_account_types (user_id, account_type, source)
    values (v_user.id, p_account_type, 'self_serve');
    v_changed := true;
  end if;

  if v_changed then
    perform app.emit_event(
      'user.signed_up', 'user', v_user.id,
      jsonb_build_object('account_type', p_account_type)
    );
  end if;

  return v_user;
end
$$;

-- Acts for a signed-in user, so service_role has no use for it. Supabase's
-- default privileges would otherwise leave it with execute.
revoke execute on function public.complete_sign_up(public.account_type, text) from public, anon, service_role;
grant execute on function public.complete_sign_up(public.account_type, text) to authenticated;
