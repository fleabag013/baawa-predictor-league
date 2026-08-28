-- =============================================================================
-- Migration 0028 — upset of the gameweek
--
-- The result the market least expected, and who called it.
--
-- This is only possible because sync_odds() refuses to touch a match once it
-- has kicked off (0021). Whatever price is stored is therefore the last one
-- offered BEFORE the game — which is the only price that means anything here.
-- Had the feed kept updating through the match, every stored probability would
-- have drifted toward the actual result and every week's "upset" would have
-- been whichever game finished most recently.
--
-- The margin is stripped out the same way the odds bar does it: 1/price for
-- each outcome, divided by their sum. So the three chances add to 100 and the
-- number shown to a player is the same number used to pick the winner here.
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
  'The finished match in each gameweek whose actual result the market rated least likely, with the players who called it. Depends on sync_odds() never repricing a match after kickoff.';

grant select on gameweek_upsets to authenticated;
