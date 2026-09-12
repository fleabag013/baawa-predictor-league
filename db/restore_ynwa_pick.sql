-- Add YNWA's missing prediction to Liverpool v Fulham, so his GW4 joker counts.
--
-- ORDER MATTERS. Run this BEFORE 0032_chip_needs_prediction.sql. That migration
-- deletes any chip with no prediction under it, which includes this joker — once
-- it has run, there is nothing left to attach a score to.
--
-- Run as the SQL editor's own role: RLS bypassed, so the 60-minute lock does not
-- apply. That is the whole point, and also the reason to think before running it.
--
-- Change the score on the first line if 2-0 is not what he says he entered.

-- 1. the prediction. Guarded: only YNWA, only this match, only if there is no
--    prediction there already, so running it twice cannot double anything.
insert into predictions (match_id, player_id, home_score, away_score)
select m.id, pl.id, 2, 0
  from matches m
  join players pl on pl.username = 'YNWA'
 where m.home = 'Liverpool' and m.away = 'Fulham' and m.gameweek = 4
   and not exists (
     select 1 from predictions p where p.match_id = m.id and p.player_id = pl.id
   );

-- 2. score it. Idempotent, and it is the only thing that writes points.
select recalculate_scores(id) from leagues where status = 'active';

-- 3. verification — the only result the editor will show you.
select pl.username,
       m.home || ' v ' || m.away                                    as match,
       p.home_score || '-' || p.away_score                          as pick,
       coalesce(m.home_score || '-' || m.away_score, 'not final')   as actual,
       c.kind                                                       as chip,
       p.points                                                     as points,
       to_char(p.submitted_at at time zone 'Asia/Kolkata', 'DD Mon HH24:MI') as saved_at
  from predictions p
  join players pl on pl.id = p.player_id
  join matches m  on m.id  = p.match_id
  left join chips c on c.match_id = p.match_id and c.player_id = p.player_id
 where pl.username = 'YNWA' and m.gameweek = 4
 order by m.kickoff;
