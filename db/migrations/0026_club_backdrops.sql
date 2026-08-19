-- =============================================================================
-- Migration 0026 — the club backdrop, and a URL that cannot break out
--
-- Two things at once, because they are the same problem.
--
-- 1. clubs.backdrop holds a picture of the club's ground, shown behind the
--    welcome card and the profile header of anyone who supports them.
--
-- 2. That URL — and players.profile_background, which has been there since
--    0006 — is interpolated straight into a CSS url(...) in the browser.
--
-- The second is why this migration is longer than it looks. profile_background
-- is player-writable (0009 granted it) and the profile page renders it for
-- OTHER people. So a player could put anything in that column and have it
-- evaluated as CSS on a hundred other screens: closing the url() early to
-- inject further declarations, or simply pointing at a server they control and
-- collecting everyone's IP address as the page loads. Neither is exotic; both
-- follow from "a string the user chose ends up inside a stylesheet".
--
-- So the check lives in the database, on both columns, where a refactor in the
-- client cannot lose it.
-- =============================================================================

/**
 * Is this something we are willing to put inside url(...)?
 *
 * Deliberately strict rather than clever. https only — no data: (which can
 * carry a whole SVG, and an SVG can carry script), no javascript:, no
 * protocol-relative //evil.example. No whitespace, quotes, parentheses,
 * backslashes or angle brackets, because every one of those is a way to end
 * the url() early or start something else.
 *
 * A legitimate image URL needs none of them; a percent-encoded one still
 * works. Anything rejected here is a URL somebody should look at twice.
 */
create or replace function safe_image_url(p_url text)
returns boolean
language sql
immutable
as $$
  select p_url is null
      or (   p_url like 'https://%'
         and p_url !~ '[[:space:]"''()\\<>{}]'
         and length(p_url) between 12 and 500);
$$;

comment on function safe_image_url(text) is
  'True for a URL safe to interpolate into a CSS url(). https only, no characters that could terminate the url() or start a new declaration.';

-- ── the backdrop itself ──────────────────────────────────────────────────────

alter table clubs
  add column if not exists backdrop        text,
  add column if not exists backdrop_credit text;

comment on column clubs.backdrop is
  'Picture of the club''s ground, shown behind the welcome card and profile header. Null renders exactly as the card did before — a missing image is not a broken card.';
comment on column clubs.backdrop_credit is
  'Photographer and licence. CC BY and CC BY-SA REQUIRE this to be displayed; it is not decoration.';

alter table clubs drop constraint if exists clubs_backdrop_safe;
alter table clubs add constraint clubs_backdrop_safe check (safe_image_url(backdrop));

-- refresh_clubs() in 0020 only ever writes name and crest, so a sync cannot
-- wipe a backdrop. Nothing to change there — noted because it is the obvious
-- worry and the answer is not obvious from here.

-- ── retro-fitting the check onto profile_background ──────────────────────────
--
-- Clear anything already stored that would not pass, THEN add the constraint.
-- The other order fails on the first bad row and leaves the column unprotected.
update players
   set profile_background = null
 where profile_background is not null
   and not safe_image_url(profile_background);

alter table players drop constraint if exists players_background_safe;
alter table players add constraint players_background_safe
  check (safe_image_url(profile_background));

-- ── setting one ──────────────────────────────────────────────────────────────

/**
 * Admin-only. Validates before writing, so a bad URL is a clear error at the
 * moment somebody pastes it rather than a card that silently renders nothing.
 */
create or replace function admin_set_club_backdrop(
  p_club text, p_url text, p_credit text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_url text := nullif(trim(p_url), '');
begin
  if not is_admin() then
    raise exception 'Admins only';
  end if;
  if not safe_image_url(v_url) then
    raise exception 'That is not a usable image address. It has to start with https:// and contain no spaces or quotes.';
  end if;

  update clubs
     set backdrop = v_url,
         backdrop_credit = nullif(trim(p_credit), ''),
         updated_at = now()
   where name = p_club;

  if not found then
    raise exception 'There is no club called %', p_club;
  end if;
end;
$$;

grant execute on function admin_set_club_backdrop(text, text, text) to authenticated;

-- Players read the columns through the existing table grant from 0020; nothing
-- but the function above may write them.
revoke update (backdrop, backdrop_credit) on clubs from authenticated, anon;
