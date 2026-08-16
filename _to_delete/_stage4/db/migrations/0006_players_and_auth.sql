-- =============================================================================
-- Migration 0006 — player profiles and username handling
--
-- Carries the World Cup's `users` fields across and closes two holes found in it:
--
--   1. USERNAME UNIQUENESS WAS ADVISORY. Signup.jsx queried `usernameLower` and
--      then wrote if the query came back empty — a read-then-write race with no
--      constraint behind it. Two people signing up at once could both pass.
--      0001's `unique` was also case-SENSITIVE, so "Flea" and "flea" would both
--      have been allowed. Fixed with a unique index on lower(username).
--
--   2. PINS WERE STORED IN PLAINTEXT. `addDoc(users, { ..., pin, ... })` wrote
--      the six digits as-is, readable by anyone who could read the collection,
--      and AdminPanel could see them. Under Supabase Auth the PIN is the
--      password: bcrypt-hashed in auth.users, never readable by anyone,
--      including the admin. PIN reset becomes a password reset.
-- =============================================================================

-- Profile fields, matching the World Cup's users collection.
alter table players
  add column full_name          text,
  add column tagline            text,
  add column profile_background text;

alter table players
  add constraint full_name_format check (
    full_name is null
    or (length(full_name) between 2 and 50 and full_name ~ '^[A-Za-z '' -]+$')
  );

alter table players
  add constraint tagline_len check (tagline is null or length(tagline) <= 120);

-- Case-insensitive uniqueness, enforced by the database rather than by a query.
alter table players drop constraint if exists players_username_key;
create unique index players_username_lower_key on players (lower(username));

-- -----------------------------------------------------------------------------
-- Signup: mirror the new auth user into players.
--
-- This runs AFTER INSERT on auth.users inside the same transaction, so a
-- rejected username rolls the auth user back too — no orphaned login with no
-- player row. The friendly message is what the signup form should display.
-- -----------------------------------------------------------------------------

create or replace function handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  insert into public.players (id, username, full_name)
  values (
    new.id,
    new.raw_user_meta_data->>'username',
    nullif(new.raw_user_meta_data->>'full_name','')
  );
  return new;
exception
  when unique_violation then
    raise exception 'That username is already taken.' using errcode = '23505';
  when check_violation then
    raise exception 'That username or name is not allowed.' using errcode = '23514';
end;
$$;

-- -----------------------------------------------------------------------------
-- Availability check for the signup form.
--
-- Needed by ANON: at signup time there is no session yet, so the players table
-- is unreadable. SECURITY DEFINER exposes exactly one bit — "is this name free"
-- — rather than opening the table. It cannot be used to list usernames, only to
-- test one at a time, which is the same information a failed signup would give.
-- -----------------------------------------------------------------------------

create or replace function username_available(p_username text)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select p_username ~ '^[A-Za-z0-9_]{3,20}$'
     and not exists (
       select 1 from players where lower(username) = lower(trim(p_username))
     );
$$;

grant execute on function username_available(text) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- Public profile view — what a player may see about anyone else.
-- Deliberately excludes is_admin and anything auth-related.
-- -----------------------------------------------------------------------------

create view player_profiles
with (security_invoker = true) as
select id, username, full_name, tagline, profile_background, created_at
  from players;

grant select on player_profiles to authenticated;

-- -----------------------------------------------------------------------------
-- Historic results per player — the "long arc" the handoff doc wanted instead of
-- a live cross-league season table. One query, complete leagues only.
-- -----------------------------------------------------------------------------

create view player_history
with (security_invoker = true) as
select s.player_id,
       s.username,
       l.id       as league_id,
       l.slug,
       l.name     as league_name,
       l.sequence,
       s.points,
       s.rank,
       s.exact_scores,
       s.correct_outcomes,
       l.ends_at
  from standings s
  join leagues l on l.id = s.league_id
 where l.status = 'complete';

grant select on player_history to authenticated;
