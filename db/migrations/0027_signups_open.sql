-- =============================================================================
-- Migration 0027 — close signups, properly
--
-- Supabase's own "allow new users to sign up" toggle stops accounts being
-- created, but the app cannot see it. The player fills in a username, a full
-- name, a PIN, confirms the PIN, and only then gets an error — four screens of
-- work to be told the door was shut before they started.
--
-- So the state lives here instead, as one flag with two jobs:
--
--   the SIGNUP PAGE reads it, through signups_open(), and shows a closed
--   screen instead of the form
--
--   the auth.users TRIGGER enforces it, so a direct API call fails too — the
--   page is a courtesy, not the lock
--
-- One source of truth. Flipping it needs no deploy and no dashboard.
-- =============================================================================

alter table settings
  add column if not exists signups_open boolean not null default true;

comment on column settings.signups_open is
  'False closes registration: the signup page shows a closed screen and handle_new_user() refuses. Reopen before a new league.';

/**
 * One bit, for a visitor with no session.
 *
 * SECURITY DEFINER because settings is not readable by anon — and should stay
 * that way, since it also holds the UPI details. This exposes whether the door
 * is open and nothing else.
 */
create or replace function signups_open()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select signups_open from settings), true);
$$;

grant execute on function signups_open() to anon, authenticated;

-- -----------------------------------------------------------------------------
-- The lock itself.
--
-- Identical to 0006 apart from the guard. This runs AFTER INSERT on auth.users
-- inside the same transaction, so raising here rolls the auth user back — no
-- orphaned login is left behind by a refused signup, exactly as a rejected
-- username already behaves.
-- -----------------------------------------------------------------------------
create or replace function handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if not coalesce((select signups_open from public.settings), true) then
    raise exception 'Entries are closed — this league has already started.'
      using errcode = '42501';
  end if;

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

/** Open or close registration. Admin only, and it takes effect immediately. */
create or replace function admin_set_signups(p_open boolean)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    raise exception 'Admins only';
  end if;
  update settings set signups_open = coalesce(p_open, true);
  return (select signups_open from settings);
end;
$$;

grant execute on function admin_set_signups(boolean) to authenticated;
