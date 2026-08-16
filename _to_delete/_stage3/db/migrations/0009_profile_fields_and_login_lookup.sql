-- =============================================================================
-- Migration 0009 — editable profile, and decoupling login from the username
--
-- Two things, and the second one is a latent bug rather than a feature.
--
-- 1. Players can edit their tagline (the battle cry) and profile background.
--    0006 added the columns; nothing was ever granted to write them.
--
-- 2. LOGIN NO LONGER DEPENDS ON THE CURRENT USERNAME.
--
--    Sign-in was mapping username -> username@bpl.internal and handing that to
--    Supabase Auth. That works right up until someone changes their username:
--    the players row updates, the auth email does not, and they can never log in
--    again — with an error saying "wrong username or PIN", which is the least
--    helpful possible description of what happened.
--
--    Rather than keep the two in sync on every rename (two writes, no
--    transaction across auth and public, and a broken account if the second
--    fails), sign-in now looks the address up. The username becomes a display
--    handle that can change freely, and the email stays whatever it was at
--    signup — permanently, invisibly, and with nothing to keep in step.
-- =============================================================================

grant update (tagline, profile_background) on players to authenticated;

-- -----------------------------------------------------------------------------
-- login_email(username) — resolve a username to the address to authenticate with.
--
-- Callable by anon, because at the login screen there is no session yet.
-- SECURITY DEFINER so it can read auth.users, which is otherwise unreadable.
--
-- What this discloses: whether a username exists, and a synthetic address that
-- was always derivable from the username anyway. It reveals nothing about the
-- PIN, and it is the same information a failed login already leaks. Returning
-- NULL for an unknown username is deliberate — the caller then produces the
-- same "wrong username or PIN" as a bad password, so this cannot be used to
-- enumerate accounts any more precisely than the login form already allows.
-- -----------------------------------------------------------------------------

create or replace function login_email(p_username text)
returns text
language sql
stable
security definer
set search_path = public, auth
as $$
  select u.email
    from players p
    join auth.users u on u.id = p.id
   where lower(p.username) = lower(trim(p_username));
$$;

grant execute on function login_email(text) to anon, authenticated;

comment on function login_email(text) is
  'Resolves a username to its auth email so sign-in survives a username change. Returns NULL if unknown — callers must report that identically to a wrong PIN.';
