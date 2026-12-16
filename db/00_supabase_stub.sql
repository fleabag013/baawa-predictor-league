-- Minimal local stand-in for the parts of Supabase the migration touches.
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
grant usage on schema public to anon, authenticated, service_role;

-- Supabase projects created with the old defaults (ours is one) hand all three
-- API roles ALL on every table, view and sequence created in public, and EXECUTE
-- on every function. Without this the suites pass on a database far stricter
-- than production, which is how public_leagues stayed writable by signed-out
-- visitors until 0040. Must come before the migrations: it only affects objects
-- created afterwards.
alter default privileges in schema public grant all on tables    to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

create schema if not exists auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  raw_user_meta_data jsonb not null default '{}'::jsonb
);
-- Supabase derives auth.uid() from the request JWT; locally we fake it with a GUC.
create or replace function auth.uid() returns uuid
language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
grant usage on schema auth to authenticated, anon, service_role;
