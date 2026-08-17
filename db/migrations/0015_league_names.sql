-- =============================================================================
-- Migration 0015 — league names
--
-- Six leagues, named in terrace English rather than by season. The old set had
-- "Deep Winter" and "Late Winter" side by side, which nobody could tell apart in
-- conversation, and mixed a season ("Autumn") with an event ("Festive").
--
--   1  GW1–5    Early Doors      the first look at everyone
--   2  GW6–10   Finding Feet     the table starts to mean something
--   3  GW11–20  The Pile-Up      TEN gameweeks — the festive congestion
--   4  GW21–25  Winter Grind     January, when nobody wants to be there
--   5  GW26–30  Fergie Time      the closing minutes
--   6  GW31–38  The Run-In       eight gameweeks to settle it
--
-- ── Why the slugs are NOT renamed ───────────────────────────────────────────
--
-- Only `name` changes. `slug` is an identifier, not a label: db/tests/05_sync.sql
-- asserts that gameweek 31 routes to slug 'run-in', and refresh_league_windows()
-- keys off the leagues rows themselves. Renaming an identifier because its
-- display label changed is how a system acquires a class of bug where two
-- things that used to be the same thing quietly are not. So slug 'late-winter'
-- now displays as "Fergie Time", and that mismatch is deliberate — the slug is
-- never shown to a player.
--
-- Keyed by `sequence` rather than slug or id, so it does the right thing on a
-- fresh database and on the live one alike.
-- =============================================================================

update leagues set name = case sequence
  when 1 then 'Early Doors'
  when 2 then 'Finding Feet'
  when 3 then 'The Pile-Up'
  when 4 then 'Winter Grind'
  when 5 then 'Fergie Time'
  when 6 then 'The Run-In'
  else name
end
where sequence between 1 and 6;
