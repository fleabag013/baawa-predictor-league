-- GW2 as the app actually has it, in IST — compare against the message before
-- sending. The app syncs every 15 minutes, so this is more current than any
-- published listing.
select 'GW' || m.gameweek                                              as gw,
       to_char(m.kickoff at time zone 'Asia/Kolkata', 'Dy DD HH24:MI') as kickoff_ist,
       to_char(m.lock_at at time zone 'Asia/Kolkata', 'Dy DD HH24:MI') as locks_ist,
       m.home || ' v ' || m.away                                       as fixture,
       m.status,
       case when m.odds_home is null then '—'
            else round(100.0 / m.odds_home
                 / (1/m.odds_home + 1/m.odds_draw + 1/m.odds_away))::text || '%' end as home_chance
  from matches m
 where m.gameweek = 2
 order by m.kickoff;

-- Can we compute an upset of the week? Only matches that were PRICED BEFORE
-- kickoff can be judged, and sync_odds stops updating a match once it starts —
-- so whatever is stored is the last pre-match price, which is exactly right.
select 'GW' || gameweek as gw,
       count(*)                                          as matches,
       count(*) filter (where odds_home is not null)     as priced,
       count(*) filter (where status = 'finished')       as finished,
       count(*) filter (where status = 'finished'
                          and odds_home is not null)     as usable_for_upset
  from matches
 where gameweek in (1, 2)
 group by gameweek
 order by gameweek;
