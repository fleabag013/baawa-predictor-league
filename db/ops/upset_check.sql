-- Why is the upset card showing what it is?
--
-- ONE query on purpose: the Supabase SQL editor only ever displays the result
-- of the last statement, so a file of separate diagnostics silently throws
-- away everything but its final section.
--
-- Section 1 — has migration 0029 actually been applied?
-- Section 2 — every match in the latest gameweek that has a finished result,
--             with the market's chance for what happened and whether it beat
--             the favourite. This is the pool the view chooses from.
-- Section 3 — what the view is returning right now.

with latest as (
  select max(gameweek) as gw from matches where status = 'finished'
)
select 1 as section,
       'migration 0029' as item,
       case when pg_get_viewdef('gameweek_upsets'::regclass) like '%favourite_price%'
            then 'APPLIED'
            else 'NOT APPLIED — run 0029_upsets_must_be_upsets.sql'
       end as detail

union all

select 2,
       'GW' || m.gameweek || '  ' || m.home || ' ' ||
       coalesce(m.home_score::text,'?') || '-' || coalesce(m.away_score::text,'?') ||
       ' ' || m.away,
       case
         when m.status <> 'finished'  then 'not finished (' || m.status || ')'
         when m.odds_home is null     then 'finished but NEVER PRICED — invisible to the view'
         else round(100.0
                    / (case when m.home_score > m.away_score then m.odds_home
                            when m.home_score = m.away_score then m.odds_draw
                            else m.odds_away end)
                    / (1/m.odds_home + 1/m.odds_draw + 1/m.odds_away), 1)::text
              || '%  '
              || case when (case when m.home_score > m.away_score then m.odds_home
                                 when m.home_score = m.away_score then m.odds_draw
                                 else m.odds_away end)
                         > least(m.odds_home, m.odds_draw, m.odds_away)
                      then 'beat the favourite — eligible'
                      else 'favourite won — not an upset'
                 end
       end
  from matches m, latest
 where m.gameweek >= latest.gw - 1

union all

select 3,
       'the card is showing',
       'GW' || u.gameweek || '  ' || u.home || ' ' || u.home_score || '-' ||
       u.away_score || ' ' || u.away || '  at ' || u.chance_pc || '%'
  from gameweek_upsets u

order by 1, 2;
