-- =============================================================================
-- Migration 0025 — one definition of the pot
--
-- The leaderboard was working the prize pool out for itself: entry fee times
-- the number of rows in the standings table. But standings starts from
-- league_entries with no `paid` filter, so it lists everyone who has JOINED —
-- and league_payouts() has always counted only those who have PAID.
--
-- So the headline figure was larger than the money that exists, every prize
-- underneath it was proportionally overstated, and the discrepancy grew with
-- every player who signed up and had not yet paid. On a ₹500 league with four
-- unpaid entries the leaderboard promised ₹2,000 that nobody had handed over.
--
-- This is the same mistake the prize percentages made in 0019 — a number the
-- database owns, restated in the client — so it gets the same fix: the pot is
-- asked for, not recomputed.
-- =============================================================================

/**
 * The pot, and the two counts behind it.
 *
 * entered is returned alongside paid deliberately. "12 paid" on its own cannot
 * be checked; "12 of 15 paid" tells the admin there are three people to chase
 * and tells everyone else why the pot is smaller than the group.
 *
 * Not SECURITY DEFINER. entries_read already lets any signed-in player see the
 * entry rows, so this needs no elevation — and a definer function returning
 * counts is one careless edit away from returning more than counts.
 */
create or replace function league_pot(p_league_id bigint)
returns table (
  entry_fee integer,
  paid      integer,
  entered   integer,
  pot       integer
)
language sql
stable
as $$
  select l.entry_fee,
         count(*) filter (where le.paid)::integer,
         count(le.player_id)::integer,
         (l.entry_fee * count(*) filter (where le.paid))::integer
    from leagues l
    left join league_entries le on le.league_id = l.id
    left join players p on p.id = le.player_id and p.pending_delete_at is null
   where l.id = p_league_id
     and (le.player_id is null or p.id is not null)
   group by l.entry_fee;
$$;

comment on function league_pot(bigint) is
  'Entry fee, paid count, entered count and the pot. The one place the pot is calculated for display; league_payouts() computes the same figure the same way for the money itself.';

grant execute on function league_pot(bigint) to authenticated;
