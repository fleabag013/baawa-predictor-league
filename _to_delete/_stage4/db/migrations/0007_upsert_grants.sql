-- =============================================================================
-- Migration 0007 — make the column grants compatible with upserts
--
-- THE BUG: saving a prediction failed with "permission denied for table
-- predictions" (SQLSTATE 42501) whenever the row already existed.
--
-- PostgREST implements upsert as INSERT ... ON CONFLICT DO UPDATE, and the
-- generated UPDATE assigns EVERY column present in the request payload — not
-- just the ones that changed. So saving {match_id, player_id, home_score,
-- away_score} needs UPDATE privilege on all four, while 0001 granted it on
-- (home_score, away_score) only. The INSERT path worked, which is why the first
-- save on a match succeeded and every edit after it failed.
--
-- `chips` had the identical problem: placing a chip for the first time inserted
-- fine, but MOVING it — the whole point of the mechanic — would have been
-- refused, because only (match_id) was granted for UPDATE.
--
-- WHY WIDENING THE GRANT IS SAFE. Column grants say which columns may be
-- written; the RLS policies still say which rows, and to what. On predictions:
--   USING      (old row) — must already be yours, on a match that has not locked
--   WITH CHECK (new row) — must still be yours, on a match that has not locked
-- So the worst a player can do with UPDATE on match_id is move their own
-- prediction between two matches that are both still open, which they could
-- already achieve by editing the other match directly. player_id cannot be
-- reassigned to anyone else — WITH CHECK forbids it. And `points` is still not
-- granted to anyone, so it remains writable only by recalculate_scores().
-- =============================================================================

grant update (match_id, player_id, home_score, away_score)
  on predictions to authenticated;

grant update (league_id, player_id, gameweek, kind, match_id)
  on chips to authenticated;

-- Belt and braces: prove `points` is still unwritable by players. If a future
-- migration ever grants it by accident, this comment is the reminder that the
-- whole anti-cheat story depends on it.
comment on column predictions.points is
  'Written ONLY by recalculate_scores(). Never granted to the authenticated role — a player who could write this could set their own score.';
