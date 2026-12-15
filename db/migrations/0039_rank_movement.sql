-- =============================================================================
-- Migration 0039 — rank movement on the leaderboard
--
-- The arrows FPL shows beside each rank: green up if you climbed, red down if
-- you slipped, nothing if you held your place. To draw them the page needs to
-- know where each player stood before, so the view now carries `prev_rank`.
--
-- "Before" means before the current gameweek, the latest one in the league
-- with a finished match. So the arrows show what this gameweek has done to the
-- table so far, and they keep showing it until the next gameweek's first
-- result comes in, which is how FPL reads.
--
-- prev_rank is ranked with the same four keys as `rank` (points, exact
-- scores, correct outcomes, joker points), so a player who has not moved
-- never gets an arrow just because the tiebreak was applied differently.
-- It is null in a league's first gameweek, when there is no earlier table to
-- compare against, and the page shows no arrow at all.
--
-- create or replace keeps the existing grants and comments. The new column is
-- appended at the end, which is the only change create or replace allows, and
-- every column before it is unchanged in name, type and order.
-- =============================================================================

create or replace view standings as
with cur as (
  -- The current gameweek: the latest one with a result in it.
  select league_id, max(gameweek) as gw
    from matches
   where status = 'finished'
   group by league_id
),
agg as (
  select
    le.league_id, le.player_id, pl.username, pl.full_name,
    pl.club, c.crest as club_crest,
    coalesce(sum(pr.points), 0)::integer                          as points,
    count(pr.id) filter (where pr.points in (5,10))::integer      as exact_scores,
    count(pr.id) filter (where pr.points in (3,5,6,10))::integer  as correct_outcomes,
    coalesce(sum(pr.points) filter (where c2.kind = 'joker'), 0)::integer as joker_points,
    count(pr.id) filter (where pr.points = 2)::integer            as wildcard_saves,
    count(pr.id)::integer                                         as picks_made,

    -- The same four keys, counting only gameweeks before the current one.
    coalesce(sum(pr.points) filter (where m.gameweek < cur.gw), 0)                    as prev_points,
    count(pr.id) filter (where pr.points in (5,10)     and m.gameweek < cur.gw)       as prev_exact,
    count(pr.id) filter (where pr.points in (3,5,6,10) and m.gameweek < cur.gw)       as prev_correct,
    coalesce(sum(pr.points) filter (where c2.kind = 'joker' and m.gameweek < cur.gw), 0) as prev_joker,

    -- Was there a table before this gameweek at all? Every entry in a league
    -- joins every match in it, so this comes out the same on every row.
    coalesce(bool_or(m.status = 'finished' and m.gameweek < cur.gw), false)          as has_prev
  from league_entries le
  join players pl on pl.id = le.player_id
  join leagues  l  on l.id = le.league_id
  left join clubs c on c.name = pl.club
  left join cur    on cur.league_id = le.league_id
  left join matches m      on m.league_id = le.league_id
  left join predictions pr on pr.match_id = m.id and pr.player_id = le.player_id
  left join chips c2       on c2.match_id  = pr.match_id
                          and c2.player_id = pr.player_id
                          and c2.kind      = 'joker'
  where pl.pending_delete_at is null
    -- 0034: a finished league keeps everyone; a live one lists only the
    -- entries that can win something.
    and (le.paid or l.status = 'complete')
  group by le.league_id, le.player_id, pl.username, pl.full_name, pl.club, c.crest
)
select
  league_id, player_id, username, full_name, club, club_crest,
  points, exact_scores, correct_outcomes, joker_points, wildcard_saves, picks_made,
  rank() over (
    partition by league_id
    order by points desc, exact_scores desc, correct_outcomes desc, joker_points desc
  )::integer                                                    as rank,
  row_number() over (
    partition by league_id
    order by points desc, exact_scores desc, correct_outcomes desc, joker_points desc,
             username asc
  )::integer                                                    as ordering,
  case when has_prev then
    rank() over (
      partition by league_id
      order by prev_points desc, prev_exact desc, prev_correct desc, prev_joker desc
    )::integer
  end                                                           as prev_rank
from agg;

comment on view standings is
  'League standings. While a league is running this is PAID entries only, so rank matches league_payouts(); once it is complete every entry appears, because a finished table is a record of what happened. prev_rank is the rank before the current gameweek (null in the first one), for the up/down arrows.';

grant select on standings to authenticated;

create or replace view public_standings as
select league_id, username, club, club_crest,
       points, exact_scores, correct_outcomes, joker_points, wildcard_saves,
       picks_made, rank, ordering, prev_rank
  from standings;

comment on view public_standings is
  'Standings for signed-out visitors: usernames only. No full_name, no player_id.';

grant select on public_standings to anon;
