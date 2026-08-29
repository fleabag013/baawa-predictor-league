-- =============================================================================
-- Migration 0029 — an upset has to actually be an upset
--
-- 0028 picked the finished match in each gameweek whose result the market
-- rated least likely, and stopped there. Nothing required that result to have
-- been unlikely in absolute terms — only that it was the least likely of the
-- ones available. So in a gameweek where few matches are both finished and
-- priced, the ranking has almost nothing to choose between, and the card
-- happily crowned Crystal Palace 1-4 Man City at 58.5% as the "biggest shock":
-- City were the favourites and City won. That is the opposite of a shock.
--
-- The fix is a floor, and the honest floor is not a percentage I pick. It is
-- the market's own favourite: a result is only a shock if the outcome that
-- happened was NOT the one the bookmakers rated most likely. Shortest price
-- wins their vote, so `winning_price > least(the three)` is exactly "the
-- market got it wrong", and it needs no magic number — a 34% outcome in a
-- 34/33/33 match still qualifies, while a 45% favourite in a 45/30/25 match
-- correctly does not.
--
-- Consequence worth stating: a gameweek in which every favourite held serve
-- now returns no row at all, and the card disappears. That is correct. Some
-- weeks nothing surprising happens, and saying so beats promoting the least
-- boring result to an upset it never was.
-- =============================================================================

create or replace view gameweek_upsets
with (security_invoker = true) as
with played as (
  select m.id as match_id, m.league_id, m.gameweek,
         m.home, m.away, m.home_logo, m.away_logo,
         m.home_score, m.away_score, m.kickoff,
         case when m.home_score > m.away_score then 'home'
              when m.home_score = m.away_score then 'draw'
              else 'away' end                                    as outcome,
         -- the market's price for what actually happened
         case when m.home_score > m.away_score then m.odds_home
              when m.home_score = m.away_score then m.odds_draw
              else m.odds_away end                               as winning_price,
         -- and the shortest price on the board: the market's favourite
         least(m.odds_home, m.odds_draw, m.odds_away)            as favourite_price,
         (1/m.odds_home + 1/m.odds_draw + 1/m.odds_away)         as overround
    from matches m
   where m.status = 'finished'
     and m.home_score is not null and m.away_score is not null
     and m.odds_home is not null
),
scored as (
  select p.*,
         round(100.0 / p.winning_price / p.overround, 1) as chance_pc
    from played p
   -- The floor. Strictly greater, so a match where the winning outcome shares
   -- the shortest price is not an upset either — the market had it joint-top.
   where p.winning_price > p.favourite_price
),
ranked as (
  select distinct on (league_id, gameweek) *
    from scored
   order by league_id, gameweek, chance_pc asc, kickoff desc
)
select r.league_id, r.gameweek, r.match_id,
       r.home, r.away, r.home_logo, r.away_logo,
       r.home_score, r.away_score, r.outcome, r.chance_pc,
       -- Everyone who got the OUTCOME right. Not the scoreline: calling a 3-0
       -- shock 2-0 is still calling the shock.
       coalesce((
         select array_agg(pl.username order by pl.username)
           from predictions pr
           join players pl on pl.id = pr.player_id
          where pr.match_id = r.match_id
            and pl.pending_delete_at is null
            and case when pr.home_score > pr.away_score then 'home'
                     when pr.home_score = pr.away_score then 'draw'
                     else 'away' end = r.outcome
       ), '{}')                                          as callers,
       -- and the smaller club: those who had the exact score
       coalesce((
         select array_agg(pl.username order by pl.username)
           from predictions pr
           join players pl on pl.id = pr.player_id
          where pr.match_id = r.match_id
            and pl.pending_delete_at is null
            and pr.home_score = r.home_score
            and pr.away_score = r.away_score
       ), '{}')                                          as exact_callers,
       -- Whether the round is actually over, so the client can decide between
       -- "upset so far" and "upset of the gameweek".
       not exists (
         select 1 from matches m2
          where m2.league_id = r.league_id
            and m2.gameweek  = r.gameweek
            and m2.status <> 'finished'
       )                                                  as gameweek_complete
  from ranked r;

comment on view gameweek_upsets is
  'The finished match in each gameweek whose actual result the market rated least likely, among results that beat the market favourite. A gameweek where every favourite won returns no row.';

grant select on gameweek_upsets to authenticated;
