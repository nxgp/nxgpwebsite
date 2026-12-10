-- Nx Exchange foundation, part 2: users, organizations and memberships with
-- row-level security (NXGP-23, spec §14 "Identity and orgs", §16).
--
-- Rules for every table in `public` (enforced by supabase/tests/rls_coverage):
--   * RLS enabled, with policies for exactly what each role may do
--   * explicit grants only; anon gets nothing
--   * prefixed ULID id with a format check

create type public.org_kind as enum ('buyer', 'publisher', 'studio', 'nxgp');
create type public.membership_role as enum ('owner', 'approver', 'member', 'finance');

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- An Exchange user. auth_user_id links the Supabase Auth account; it is null
-- until the account is linked (NXGP-21 owns sign-up and linking) and is set to
-- null if the Auth account is deleted, so audit references keep pointing here.
-- Whoever creates users rows (NXGP-21) must strip leading and trailing
-- whitespace from the name, cap it at 200 characters, strip again (a cut can
-- leave a space at the end), and store null if the result is empty. Whitespace
-- means Postgres [[:space:]], as create_organization uses. The 200 counts
-- Unicode code points (Postgres length()), not bytes or UTF-16 units. Then the
-- check below never rejects a sign-up.
create table public.users (
  id text primary key default app.new_id('usr')
    check (id ~ '^usr_[0-9A-HJKMNP-TV-Z]{26}$'),
  auth_user_id uuid unique references auth.users (id) on delete set null,
  email text not null check (email ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
  name text check (name is null or (name !~ '^[[:space:]]|[[:space:]]$' and length(name) between 1 and 200)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index users_email_lower_key on public.users (lower(email));

create table public.organizations (
  id text primary key default app.new_id('org')
    check (id ~ '^org_[0-9A-HJKMNP-TV-Z]{26}$'),
  kind public.org_kind not null,
  name text not null check (name !~ '^[[:space:]]|[[:space:]]$' and length(name) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.memberships (
  id text primary key default app.new_id('mem')
    check (id ~ '^mem_[0-9A-HJKMNP-TV-Z]{26}$'),
  org_id text not null references public.organizations (id) on delete cascade,
  user_id text not null references public.users (id) on delete cascade,
  role public.membership_role not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, user_id)
);
create index memberships_user_id_idx on public.memberships (user_id);

create trigger users_touch_updated_at before update on public.users
  for each row execute function app.touch_updated_at();
create trigger organizations_touch_updated_at before update on public.organizations
  for each row execute function app.touch_updated_at();
create trigger memberships_touch_updated_at before update on public.memberships
  for each row execute function app.touch_updated_at();

alter table public.users enable row level security;
alter table public.organizations enable row level security;
alter table public.memberships enable row level security;

-- ---------------------------------------------------------------------------
-- Policy helpers. security definer so policies can read memberships without
-- recursing through memberships' own RLS. Each one only answers a yes/no or
-- returns the caller's own id.
-- ---------------------------------------------------------------------------

-- The caller's usr_ id, from the Supabase Auth JWT. Null when not signed in or
-- when the Auth account isn't linked to a user yet.
create function app.current_user_id() returns text
language sql stable security definer
set search_path = ''
as $$
  select id from public.users where auth_user_id = (select auth.uid())
$$;

create function app.is_org_member(p_org text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships
    where org_id = p_org and user_id = app.current_user_id()
  )
$$;

create function app.has_org_role(p_org text, p_roles public.membership_role[]) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships
    where org_id = p_org and user_id = app.current_user_id() and role = any (p_roles)
  )
$$;

create function app.shares_org_with(p_user text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships mine
    join public.memberships theirs on theirs.org_id = mine.org_id
    where mine.user_id = app.current_user_id() and theirs.user_id = p_user
  )
$$;

grant execute on function
  app.current_user_id(),
  app.is_org_member(text),
  app.has_org_role(text, public.membership_role[]),
  app.shares_org_with(text)
to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Grants and policies
-- ---------------------------------------------------------------------------

-- users: see yourself and the people in your organizations; edit only your
-- own name. Email and auth_user_id are not writable by users.
grant select on public.users to authenticated;
grant update (name) on public.users to authenticated;

create policy users_select_self_or_comember on public.users
  for select to authenticated
  using (id = (select app.current_user_id()) or app.shares_org_with(id));

create policy users_update_self on public.users
  for update to authenticated
  using (id = (select app.current_user_id()))
  with check (id = (select app.current_user_id()));

-- organizations: members read; owners rename. Created only through
-- public.create_organization() so the creator always becomes the owner.
grant select on public.organizations to authenticated;
grant update (name) on public.organizations to authenticated;

create policy organizations_select_member on public.organizations
  for select to authenticated
  using (app.is_org_member(id));

create policy organizations_update_owner on public.organizations
  for update to authenticated
  using (app.has_org_role(id, '{owner}'))
  with check (app.has_org_role(id, '{owner}'));

-- memberships: members read their organization's roster. No direct writes;
-- invitations and role changes come with NXGP-21.
grant select on public.memberships to authenticated;

create policy memberships_select_member on public.memberships
  for select to authenticated
  using (app.is_org_member(org_id));

-- ---------------------------------------------------------------------------
-- Service functions (called through the service layer via rpc())
-- ---------------------------------------------------------------------------

-- Create an organization and make the caller its owner in one transaction.
-- Only buyer organizations are self-serve for now; other kinds wait on a
-- product decision.
create function public.create_organization(
  p_name text,
  p_kind public.org_kind default 'buyer'
) returns public.organizations
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_user text := app.current_user_id();
  v_org public.organizations;
begin
  -- 28000 = not signed in (or Auth account not linked); 42501 = not allowed.
  -- The service layer maps these to `unauthenticated` and `forbidden`.
  if v_user is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if p_kind is distinct from 'buyer' then
    raise exception 'only buyer organizations can be created' using errcode = '42501';
  end if;

  -- Store the name without leading or trailing whitespace of any kind (not
  -- only spaces): the table's check rejects padded names.
  insert into public.organizations (name, kind)
  values (regexp_replace(p_name, '^[[:space:]]+|[[:space:]]+$', '', 'g'), p_kind)
  returning * into v_org;

  insert into public.memberships (org_id, user_id, role)
  values (v_org.id, v_user, 'owner');

  return v_org;
end
$$;

revoke execute on function public.create_organization(text, public.org_kind) from public, anon;
grant execute on function public.create_organization(text, public.org_kind) to authenticated;
