-- =============================================================================
-- Migration 0036 — drop prize_split
--
-- Run ONLY after the build that reads leagues.prize_pc is live on Vercel.
-- Before that, the deployed app still reads prize_split, and the rules page and
-- the leaderboard pot card depend on it.
--
-- Since 0035 nothing in the database reads this table. Leaving it would keep a
-- second copy of the money that anyone could edit and believe had done
-- something. Rule 7: one source for the money.
-- =============================================================================

drop table if exists prize_split;
