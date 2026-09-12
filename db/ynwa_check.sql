-- One player, one match: what is actually stored?
--
-- Prompted by YNWA reporting he entered 2-0 and placed a joker, with only the
-- joker showing. ONE query — the Supabase editor shows only the last result.
--
-- 1  EVERY chip in the active league with no prediction under it. This is the
--    full extent of it, not just YNWA — worth knowing before you reply to him.
-- 2  YNWA's picks and chips across the most recently finished gameweek, so you
--    can see whether a prediction row exists at all, and the timestamps.

with lg as (select id from leagues where status = 'active' order by sequence limit 1)

select 1 as section,
       pl.username || '  ·  ' || c.kind || '  ·  GW' || c.gameweek as item,
       m.home || ' v ' || m.away
         || '  ·  chip placed ' || to_char(c.placed_at at time zone 'Asia/Kolkata', 'DD Mon HH24:MI')
         || '  ·  locked '      || to_char(m.lock_at   at time zone 'Asia/Kolkata', 'DD Mon HH24:MI')
         || case when m.status = 'finished'
                 then '  ·  FINISHED ' || m.home_score || '-' || m.away_score
                 else '  ·  ' || m.status end as detail
  from chips c
  join lg         on lg.id = c.league_id
  join players pl on pl.id = c.player_id
  join matches m  on m.id  = c.match_id
 where not exists (
   select 1 from predictions p
    where p.match_id = c.match_id and p.player_id = c.player_id
 )

union all

select 2,
       'YNWA  GW' || m.gameweek || '  ' || m.home || ' v ' || m.away,
       coalesce(p.home_score || '-' || p.away_score, 'NO PREDICTION')
         || coalesce('  ·  ' || c.kind, '')
         || case when p.id is not null
                 then '  ·  pick saved ' ||
                      to_char(p.submitted_at at time zone 'Asia/Kolkata', 'DD Mon HH24:MI')
                 else '' end
  from matches m
  join lg on lg.id = m.league_id
  left join players pl     on pl.username = 'YNWA'
  left join predictions p  on p.match_id = m.id and p.player_id = pl.id
  left join chips c        on c.match_id = m.id and c.player_id = pl.id
 where m.gameweek = (select max(gameweek) from matches where status = 'finished')

order by 1, 2;
