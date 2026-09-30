-- League structure review. Read-only.
--
-- ONE query: the Supabase editor only shows the last statement's result.
--
-- 1  the calendar, GW6-38: dates in IST, fixture count, and the days of rest
--    since the previous gameweek's last kickoff. Real gaps are where a league
--    boundary can go without a turnaround squeeze.
-- 2  league 1's race after each gameweek (paid entries): leader, lead over
--    2nd, spread from 1st to 10th. Shows when the title stopped being live.
-- 3  league 1 gameweek scores: median and best per gameweek. The best-minus-
--    median is roughly how many points one great week can make up.

with gws as (
  select gameweek,
         min(kickoff) as first_kick,
         max(kickoff) as last_kick,
         count(*)     as n,
         min(league_id) as league_id
    from matches
   where status <> 'postponed'
   group by gameweek
),
-- rest is computed before the GW6 filter, so GW6 still sees GW5's last kickoff
cal as (
  select g.*, g.first_kick - lag(g.last_kick) over (order by g.gameweek) as rest
    from gws g
),
l1 as (select id from leagues where sequence = 1),
gw_pts as (
  select le.player_id, m.gameweek, coalesce(sum(pr.points), 0) as pts
    from l1
    join league_entries le on le.league_id = l1.id and le.paid
    join matches m         on m.league_id  = l1.id
    left join predictions pr on pr.match_id = m.id and pr.player_id = le.player_id
   group by le.player_id, m.gameweek
),
cum as (
  select player_id, gameweek,
         sum(pts) over (partition by player_id order by gameweek) as total
    from gw_pts
),
ranked as (
  select c.*, p.username,
         row_number() over (partition by gameweek order by total desc, p.username) as pos
    from cum c join players p on p.id = c.player_id
)

select 1 as section,
       lpad(g.gameweek::text, 2, '0')                                          as a,
       coalesce(l.name, '?')                                                   as b,
       to_char(g.first_kick at time zone 'Asia/Kolkata', 'Dy DD Mon')
         || ' - ' || to_char(g.last_kick at time zone 'Asia/Kolkata', 'Dy DD Mon') as c,
       g.n || ' matches'                                                        as d,
       coalesce(extract(day from g.rest)::int::text || ' days rest', '')        as e
  from cal g
  left join leagues l on l.id = g.league_id
 where g.gameweek >= 6

union all

select 2,
       'after GW' || gameweek,
       max(username) filter (where pos = 1) || ' on ' || max(total) filter (where pos = 1),
       'lead over 2nd: ' || (max(total) filter (where pos = 1) - max(total) filter (where pos = 2)),
       '1st to 10th: '   || (max(total) filter (where pos = 1) - max(total) filter (where pos = 10)),
       count(*) || ' players'
  from ranked
 group by gameweek

union all

select 3,
       'GW' || gameweek,
       'median ' || percentile_cont(0.5) within group (order by pts)::int,
       'best '   || max(pts),
       'worst '  || min(pts),
       'best - median: ' || (max(pts) - percentile_cont(0.5) within group (order by pts)::int)
  from gw_pts
 group by gameweek

order by 1, 2;
