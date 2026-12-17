-- Nx Exchange foundation, part 4: every write emits a domain event and is
-- audited (NXGP-23, spec §13 module rules, §14, §16).
--
-- create_organization() now emits an event. Renames move out of direct table
-- updates into rename_organization() and update_my_name(), which emit events;
-- the two direct update grants and their policies go. The identity tables get
-- the audit trigger from the previous migration.

-- ---------------------------------------------------------------------------
-- Service functions
-- ---------------------------------------------------------------------------

-- Same as before, plus the event. Grants are kept by `create or replace`.
create or replace function public.create_organization(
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

  perform app.emit_event(
    'organization.created', 'organization', v_org.id,
    jsonb_build_object('name', v_org.name, 'kind', v_org.kind, 'owner_user_id', v_user),
    v_org.id
  );

  return v_org;
end
$$;

-- Rename an organization. Owners only. An unknown organization gets the same
-- 42501 as one the caller doesn't own, so the answer never says whether it
-- exists. Trims like create_organization; a name that is already current
-- writes nothing and emits nothing.
create function public.rename_organization(p_org text, p_name text)
returns public.organizations
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_user text := app.current_user_id();
  v_name text := regexp_replace(p_name, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  v_org public.organizations;
begin
  if v_user is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if not app.has_org_role(p_org, '{owner}') then
    raise exception 'only an owner can rename an organization' using errcode = '42501';
  end if;

  select * into v_org from public.organizations where id = p_org for update;
  if v_org.name is not distinct from v_name then
    return v_org;
  end if;

  update public.organizations set name = v_name where id = p_org returning * into v_org;

  perform app.emit_event(
    'organization.renamed', 'organization', v_org.id,
    jsonb_build_object('name', v_org.name),
    v_org.id
  );

  return v_org;
end
$$;

-- Change the caller's own display name. Trims like create_organization; a
-- blank result is stored as null. A name that is already current writes
-- nothing and emits nothing.
create function public.update_my_name(p_name text)
returns public.users
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_user text := app.current_user_id();
  v_name text := nullif(regexp_replace(p_name, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  v_row public.users;
begin
  if v_user is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;

  select * into v_row from public.users where id = v_user for update;
  if v_row.name is not distinct from v_name then
    return v_row;
  end if;

  update public.users set name = v_name where id = v_user returning * into v_row;

  perform app.emit_event(
    'user.renamed', 'user', v_row.id,
    jsonb_build_object('name', v_row.name)
  );

  return v_row;
end
$$;

revoke execute on function public.rename_organization(text, text) from public, anon;
grant execute on function public.rename_organization(text, text) to authenticated;
revoke execute on function public.update_my_name(text) from public, anon;
grant execute on function public.update_my_name(text) to authenticated;

-- These three act for a signed-in user, so service_role has no use for them.
-- Supabase's default privileges would otherwise leave it with execute.
revoke execute on function public.create_organization(text, public.org_kind) from service_role;
revoke execute on function public.rename_organization(text, text) from service_role;
revoke execute on function public.update_my_name(text) from service_role;

-- ---------------------------------------------------------------------------
-- Direct renames are gone: the functions above are the only way
-- ---------------------------------------------------------------------------

revoke update (name) on public.organizations from authenticated;
revoke update (name) on public.users from authenticated;
drop policy organizations_update_owner on public.organizations;
drop policy users_update_self on public.users;

-- ---------------------------------------------------------------------------
-- Audit triggers. users has no org column, so its entries have no org_id and
-- are not readable through the API.
-- ---------------------------------------------------------------------------

create trigger organizations_audit after insert or update or delete on public.organizations
  for each row execute function app.audit_row_change('id');
create trigger memberships_audit after insert or update or delete on public.memberships
  for each row execute function app.audit_row_change('org_id');
create trigger users_audit after insert or update or delete on public.users
  for each row execute function app.audit_row_change();
