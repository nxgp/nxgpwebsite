-- Nx Exchange foundation, part 1: the private `app` schema, least-privilege
-- defaults and prefixed ULID ids (NXGP-23, spec §13 module rules, §14).

create extension if not exists pgcrypto with schema extensions;

-- Helpers live in `app`. PostgREST only exposes `public` and `graphql_public`
-- (config.jsonc, api.schemas), so nothing here is reachable over the Data API.
create schema app;
revoke all on schema app from public, anon;
grant usage on schema app to authenticated, service_role;

-- Least privilege by default. Supabase grants every new table and function in
-- `public` to anon and authenticated; turn that off so each migration has to
-- grant exactly what a table or function needs. service_role keeps its grants
-- for background jobs. supabase/tests/rls_coverage.test.sql enforces this.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from public, anon, authenticated;
-- Postgres grants EXECUTE on every new function to PUBLIC through a global
-- default that a per-schema revoke can't remove, so revoke it globally too.
-- This covers functions our migrations create directly: grant execute on them
-- explicitly. It does not cover functions that extensions install; see the
-- function-permissions notes in supabase/README.md.
alter default privileges for role postgres revoke execute on functions from public;

-- A 26-character ULID in Crockford base32: a 48-bit millisecond timestamp
-- (10 chars) then 80 random bits (16 chars). Ids sort by creation time to the
-- millisecond; within one millisecond the order is random, so never use id
-- order as event order.
create function app.ulid() returns text
language plpgsql volatile
set search_path = ''
as $$
declare
  alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  ts bigint := floor(extract(epoch from clock_timestamp()) * 1000);
  rnd bytea := extensions.gen_random_bytes(10);
  res text := '';
  acc bigint := 0;
  bits int := 0;
begin
  for i in reverse 9..0 loop
    res := res || substr(alphabet, ((ts >> (i * 5)) & 31)::int + 1, 1);
  end loop;
  for i in 0..9 loop
    acc := (acc << 8) | get_byte(rnd, i);
    bits := bits + 8;
    while bits >= 5 loop
      bits := bits - 5;
      res := res || substr(alphabet, ((acc >> bits) & 31)::int + 1, 1);
    end loop;
    acc := acc & ((1::bigint << bits) - 1);
  end loop;
  return res;
end
$$;

-- Prefixed ids read like sentences in logs: usr_01J..., org_01J..., mem_01J...
-- Every table uses this as its id default, so any insert path gets a valid id.
create function app.new_id(prefix text) returns text
language sql volatile
set search_path = ''
as $$
  select prefix || '_' || app.ulid()
$$;

create function app.touch_updated_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

grant execute on function app.ulid(), app.new_id(text) to authenticated, service_role;
