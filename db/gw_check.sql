-- Sanity check before a gameweek message goes out.
--
-- >>> CHANGE THE NUMBER ON THE `gw` LINE BELOW AND NOTHING ELSE. <<<
--
-- ONE query: the Supabase editor only shows the last statement's result.
--
-- 1  the league, and which gameweeks belong to it
-- 2  every fixture in that gameweek, in IST, with whether it is priced and
--    whether the kickoff is still the midnight-UTC placeholder (unannounced)
-- 3  progress: played vs total, which is the "past halfway" claim
-- 4  the top of the table, for anything quoted in the message

with gw as (select 5 as n),        -- <<< the gameweek to check
lg as (
  select * from leagues where status = 'active' order by sequence limit 1
)
select 1 as section,
       'league' as item,
       lg.name || '  ·  gameweeks ' || lg.first_gw || '-' || lg.last_gw ||
       '  ·  ' || lg.status as detail,
       '' as ord
  from lg

union all

select 2,
       to_char(m.kickoff at time zone 'Asia/Kolkata', 'Dy DD Mon  HH12:MI AM'),
       m.home || ' v ' || m.away
       || case when m.odds_home is null then '   ·  NOT PRICED' else '' end
       || case when kickoff_unconfirmed(m.kickoff) then '   ·  KICKOFF NOT CONFIRMED' else '' end
       || case when m.status <> 'scheduled' then '   ·  ' || m.status else '' end,
       to_char(m.kickoff, 'YYYY-MM-DD HH24:MI')
  from matches m, lg
 where m.gameweek = (select n from gw) and m.league_id = lg.id

union all

select 3,
       'progress',
       count(*) filter (where m.status = 'finished')::text || ' of ' ||
       count(*)::text || ' games played' ||
       case when count(*) > 0 and count(*) filter (where m.status = 'finished') * 2 > count(*)
            then '  ·  past halfway'
            else '  ·  NOT past halfway — fix the message' end,
       ''
  from matches m, lg
 where m.league_id = lg.id

union all

select 4,
       'rank ' || s.rank || '  ' || s.username,
       s.points || ' pts',
       lpad(s.rank::text, 3, '0')
  from standings s, lg
 where s.league_id = lg.id and s.rank <= 3

order by 1, 4, 2;
