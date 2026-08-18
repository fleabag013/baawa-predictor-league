-- =============================================================================
-- Migration 0022 — past predictions, per league and gameweek
--
-- The profile already shows how a player FINISHED each league. This is the
-- layer underneath: what they actually picked, match by match, and what it was
-- worth.
--
-- ── Why this cannot leak an unlocked pick ──────────────────────────────────
-- Two independent guards, either of which would be enough:
--
--   1. `where m.lock_at <= now()` in the view body.
--   2. security_invoker = true, so predictions_read from 0002 still applies to
--      whoever is querying — your own picks always, everyone else's only after
--      their match has locked.
--
-- The second is the one that matters. A view without it runs as its owner,
-- which is postgres, which bypasses RLS entirely — and this view is queried
-- with an arbitrary player_id straight from the URL. That combination is
-- exactly how a "view someone's profile" page becomes a way to read the
-- favourite's picks an hour before kickoff.
-- =============================================================================

create or replace view player_picks
with (security_invoker = true) as
select p.player_id,
       m.league_id,
       l.name       as league_name,
       l.sequence   as league_sequence,
       m.gameweek,
       m.id         as match_id,
       m.kickoff,
       m.home, m.away,
       m.home_logo, m.away_logo,
       m.home_score, m.away_score,
       m.status,
       p.home_score as pick_home,
       p.away_score as pick_away,
       p.points,
       c.kind       as chip
  from predictions p
  join matches m on m.id = p.match_id
  join leagues l on l.id = m.league_id
  left join chips c on c.match_id = p.match_id and c.player_id = p.player_id
 where m.lock_at <= now();

comment on view player_picks is
  'Locked picks with the result beside them. security_invoker keeps predictions_read in force — never drop it, this view is queried with a player_id taken from the URL.';

grant select on player_picks to authenticated;

-- -----------------------------------------------------------------------------
-- Which leagues a player has picks in, for the tab strip.
--
-- A separate call rather than deriving the tabs from the rows, so opening a
-- profile does not pull every pick of every league before it can draw anything.
-- Over a full season that is 380 rows for one tab's worth of reading.
--
-- Not SECURITY DEFINER: it must see exactly what the caller is allowed to see,
-- which for another player is their locked picks only.
-- -----------------------------------------------------------------------------
create or replace function player_pick_leagues(p_player_id uuid)
returns table (
  league_id       bigint,
  league_name     text,
  league_sequence integer,
  picks           integer,
  points          integer
)
language sql
stable
as $$
  select league_id, league_name, league_sequence,
         count(*)::integer,
         coalesce(sum(points), 0)::integer
    from player_picks
   where player_id = p_player_id
   group by league_id, league_name, league_sequence
   order by league_sequence;
$$;

grant execute on function player_pick_leagues(uuid) to authenticated;
