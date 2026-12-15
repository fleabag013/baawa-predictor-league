-- Why did last night's points not move?
--
-- ONE query: the Supabase editor only shows the last statement's result.
--
-- Section 1 — the sync clock. sync_all() runs scoring for every league on
--             every tick, so if these stamps are stale the sync is not
--             running (or is throwing) and nothing downstream can be right.
-- Section 2 — every match kicking off in the last three days: is it finished,
--             does it have a score, was it priced.
-- Section 3 — the direct test, independent of any theory: predictions on
--             finished matches whose stored points disagree with what the
--             scoring rules say they should be. This is the one that matters.
--             Zero rows here means scoring is correct and the problem is that
--             the matches never reached 'finished'.
-- Section 4 — per-match tally of predictions still sitting on zero.

with recent as (
  select * from matches
   where kickoff > now() - interval '3 days'
),
expected as (
  select p.id,
         p.points as stored,
         case
           when not (sign(p.home_score - p.away_score) = sign(m.home_score - m.away_score))
                and c.kind = 'wildcard'                                    then 2
           when not (sign(p.home_score - p.away_score) = sign(m.home_score - m.away_score))
                                                                           then 0
           when p.home_score = m.home_score and p.away_score = m.away_score
                and c.kind = 'joker'                                       then 10
           when p.home_score = m.home_score and p.away_score = m.away_score then 5
           when c.kind = 'joker'                                           then 6
           else 3
         end as should_be,
         m.home, m.away, m.home_score as mh, m.away_score as ma,
         pl.username, p.home_score as ph, p.away_score as pa
    from predictions p
    join matches m  on m.id = p.match_id
    join players pl on pl.id = p.player_id
    left join chips c on c.match_id = p.match_id and c.player_id = p.player_id
   where m.status = 'finished'
     and m.home_score is not null and m.away_score is not null
     and m.kickoff > now() - interval '7 days'
)
select 1 as section, 'sync clock' as item,
       'odds refreshed ' || coalesce(to_char(s.odds_refreshed_at,'DD Mon HH24:MI'),'never')
       || '  ·  standings ' || coalesce(to_char(s.standings_refreshed_at,'DD Mon HH24:MI'),'never')
       || '  ·  now ' || to_char(now(),'DD Mon HH24:MI') || ' UTC' as detail
  from settings s

union all

select 2,
       to_char(r.kickoff,'DD Mon HH24:MI') || '  ' || r.home || ' ' ||
       coalesce(r.home_score::text,'?') || '-' || coalesce(r.away_score::text,'?') ||
       ' ' || r.away,
       r.status
       || case when r.status = 'finished' and r.home_score is null
               then '  ·  FINISHED BUT NO SCORE' else '' end
       || case when r.odds_home is null then '  ·  unpriced' else '' end
  from recent r

union all

-- The important one. Any row here is a prediction the scorer got wrong.
select 3,
       'MISSCORED  ' || e.username || '  ' || e.home || ' ' || e.mh || '-' || e.ma ||
       ' ' || e.away || '  (picked ' || e.ph || '-' || e.pa || ')',
       'stored ' || e.stored || ', should be ' || e.should_be
  from expected e
 where e.stored is distinct from e.should_be

union all

select 4,
       'zeroes on  ' || e.home || ' ' || e.mh || '-' || e.ma || ' ' || e.away,
       count(*) filter (where e.stored = 0)::text || ' of ' || count(*)::text
       || ' predictions on zero'
  from expected e
 group by e.home, e.away, e.mh, e.ma

order by 1, 2;
