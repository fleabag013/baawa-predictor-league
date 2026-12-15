-- Final result of the completed league, with the money.
--
-- ONE query: the Supabase editor only shows the last statement's result.
--
-- 1  the payouts, from league_payouts() — the same function that decides the
--    money, so the announcement cannot disagree with what is actually owed.
--    Tied ranks pool their prize positions and split equally. Paid entries only.
-- 2  the full final table, everyone, paid or not, for the announcement itself.

with lg as (
  select id, name from leagues
   where status = 'complete'
   order by sequence desc
   limit 1
)

select 1 as section,
       coalesce(lpad(p.rank::text, 2, ' '), ' —')  as pos,
       p.username                                   as player,
       coalesce(p.points::text, '')                 as pts,
       '₹' || p.payout                              as payout
  from lg, league_payouts(lg.id) p

union all

select 2,
       lpad(s.rank::text, 2, ' '),
       s.username || case when le.paid then '' else '   (unpaid)' end,
       s.points::text,
       s.exact_scores || ' exact · ' || s.correct_outcomes || ' outcomes · '
         || s.joker_points || ' from jokers · ' || s.wildcard_saves || ' saved'
  from lg
  join standings s      on s.league_id = lg.id
  join league_entries le on le.league_id = lg.id and le.player_id = s.player_id

order by 1, 2, 3;
