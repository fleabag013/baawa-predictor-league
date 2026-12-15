-- Is the odds feed working? Read-only.
--
-- ONE query: the Supabase editor only shows the last statement's result.
--
-- 1  when the sync last called the odds API, and whether it is due again now
--    (odds_due: every 12h, every 2h when a match kicks off within 8h)
-- 2  the next ten unplayed fixtures: priced or not, and how old the price is
-- 3  totals: unplayed fixtures priced vs not, and the newest price anywhere

select 1 as section,
       'last odds call'                                                        as item,
       coalesce(to_char(odds_refreshed_at at time zone 'Asia/Kolkata', 'Dy DD Mon HH12:MI AM') || ' IST',
                'never')                                                       as detail,
       ''                                                                      as ord
  from settings
union all
select 1, 'due now?', case when odds_due() then 'yes, the next sync tick will call the API' else 'no' end, ''

union all
select * from (
  select 2,
         to_char(kickoff at time zone 'Asia/Kolkata', 'Dy DD Mon HH12:MI AM') || '  ' || home || ' v ' || away,
         case when odds_home is null then 'NOT PRICED'
              else odds_home || ' / ' || odds_draw || ' / ' || odds_away
                   || '   updated ' || to_char(odds_updated_at at time zone 'Asia/Kolkata', 'DD Mon HH12:MI AM')
         end,
         to_char(kickoff, 'YYYYMMDDHH24MI')
    from matches
   where status in ('scheduled', 'live') and kickoff > now()
   order by kickoff
   limit 10
) nxt

union all
select 3, 'unplayed fixtures priced',
       count(*) filter (where odds_home is not null) || ' of ' || count(*), ''
  from matches where status = 'scheduled' and kickoff > now()
union all
select 3, 'newest price anywhere',
       coalesce(to_char(max(odds_updated_at) at time zone 'Asia/Kolkata', 'Dy DD Mon HH12:MI AM') || ' IST', 'none'), ''
  from matches

order by 1, 4, 2;
