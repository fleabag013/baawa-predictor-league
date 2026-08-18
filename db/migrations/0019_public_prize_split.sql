-- =============================================================================
-- Migration 0019 — the prize split is public, and read from one place
--
-- The split was written down in THREE places: prize_split (which decides the
-- money), a constant in Leaderboard.jsx, and prose in Rules.jsx. Changing the
-- admin cut from 15% to 10% in migration 0017 moved the money and left both
-- screens saying 15%.
--
-- That is not a stale label. The leaderboard COMPUTES the rupee figures from its
-- own constants, so after 0017 it would have shown third place ₹350 while
-- league_payouts() actually paid ₹525. A screen that misstates the money in a
-- game people have paid into is the worst kind of wrong.
--
-- Both screens now read prize_split. The rules page is reachable before signing
-- in — it is linked from the landing page for people deciding whether to join —
-- so anon needs to read it too. There is nothing sensitive here: this is the
-- single most public fact about the competition.
-- =============================================================================

drop policy if exists prize_split_read on prize_split;
create policy prize_split_read on prize_split
  for select to anon, authenticated using (true);

grant select on prize_split to anon;
