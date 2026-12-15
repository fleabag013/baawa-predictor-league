-- =============================================================================
-- Launch night — the things that decide whether tonight goes smoothly
--
-- ONE query on purpose. The Supabase SQL editor only shows the result of the
-- last statement you run, so a file of six selects silently throws five of them
-- away — which is exactly what happened the first time this was written.
--
-- Paste the whole thing, hit Run, read top to bottom.
-- Anything starting STOP or CHECK needs you.
-- =============================================================================

with lg as (
  select * from leagues
   where status in ('active','open','upcoming')
   order by sequence limit 1
),
pot as (
  select * from league_pot((select id from lg))
),
opener as (
  select * from matches
   where kickoff > now() - interval '6 hours'
   order by kickoff limit 1
),
gw1 as (
  select count(distinct pr.player_id) as pickers,
         count(*)                     as picks,
         max(pr.updated_at)           as last_pick
    from predictions pr
    join matches m on m.id = pr.match_id
   where m.gameweek = 1
),
rows as (

  -- 1 · the opener. lock_at is generated from kickoff, so if this is wrong
  --     nothing else matters: picks freeze at the wrong moment for everybody.
  select 10 as n, '1 · opener' as section,
         coalesce((select home || ' v ' || away from opener), 'no fixture found') as item,
         coalesce((select
             'kicks off ' || to_char(kickoff at time zone 'Asia/Kolkata', 'Dy DD Mon HH24:MI')
             || '  ·  locks ' || to_char(lock_at at time zone 'Asia/Kolkata', 'HH24:MI')
             || '  ·  ' || case when lock_at <= now() then 'LOCKED'
                                else 'locks in ' || to_char(lock_at - now(), 'HH24:MI') end
             || '  ·  ' || status
           from opener), 'STOP — no upcoming fixture. Has the sync ever run?') as detail

  -- 2 · money and numbers
  union all select 20, '2 · entries', 'signed up',
    (select count(*)::text from players where pending_delete_at is null)
  union all select 21, '2 · entries', 'entered the league',
    (select entered::text from pot)
  union all select 22, '2 · entries', 'paid',
    (select paid::text from pot) || ' of ' || (select entered::text from pot)
  union all select 23, '2 · entries', 'pot',
    '₹' || (select pot::text from pot) || '  (fee ₹' || (select entry_fee::text from lg) || ')'

  -- 3 · the chase list, by name. A general reminder moves nobody.
  union all
  select 30, '3 · not paid', p.username,
         case when le.player_id is null then 'never entered the league'
              else 'entered, not paid' end
         || ' · signed up ' || to_char(p.created_at at time zone 'Asia/Kolkata', 'DD Mon HH24:MI')
    from players p
    left join league_entries le
      on le.player_id = p.id and le.league_id = (select id from lg)
   where p.pending_delete_at is null
     and coalesce(le.paid, false) = false

  -- 4 · is the game actually working? Real picks by real players are the only
  --     proof the whole chain holds: signup, payment gate, RLS, upsert.
  union all select 40, '4 · picks', 'GW1 activity',
    case when (select picks from gw1) = 0
      then 'CHECK — nobody has made a single pick yet'
      else (select pickers::text from gw1) || ' player(s), '
           || (select picks::text from gw1) || ' picks, last at '
           || (select to_char(last_pick at time zone 'Asia/Kolkata', 'HH24:MI') from gw1) end

  -- 5 · the feeds. The sync is what scores tonight's match.
  union all select 50, '5 · feeds', 'fixture sync',
    case when (select max(updated_at) from matches) > now() - interval '45 minutes'
      then 'OK — ' || to_char((select max(updated_at) from matches)
                                at time zone 'Asia/Kolkata', 'HH24:MI') || ' IST'
      else 'STOP — last sync ' || to_char((select max(updated_at) from matches)
                                at time zone 'Asia/Kolkata', 'DD Mon HH24:MI')
           || ' IST. The cron job is not firing, so tonight will not score.' end
  union all select 51, '5 · feeds', 'odds',
    case when (select odds_refreshed_at from settings) is null then 'CHECK — never fetched'
         when (select odds_refreshed_at from settings) > now() - interval '13 hours' then 'OK'
         else 'CHECK — stale since ' || to_char((select odds_refreshed_at from settings)
                at time zone 'Asia/Kolkata', 'DD Mon HH24:MI') end
  union all select 52, '5 · feeds', 'league table',
    case when (select count(*) from pl_standings) = 0
      then 'CHECK — empty (normal until the season has started)'
      else 'OK — ' || (select count(*)::text from pl_standings) || ' clubs' end
  union all select 53, '5 · feeds', 'telegram queue',
    case when (select count(*) from players where announced_at is null)
            + (select count(*) from league_entries where paid and paid_announced_at is null)
            + (select count(*) from match_changes where announced_at is null) = 0
      then 'OK — nothing waiting'
      else 'CHECK — ' || ((select count(*) from players where announced_at is null)
            + (select count(*) from league_entries where paid and paid_announced_at is null)
            + (select count(*) from match_changes where announced_at is null))::text
           || ' unsent' end

  -- 6 · can people pay? The page hides the QR when its amount disagrees with
  --     the fee — correct, and silent.
  union all select 60, '6 · payment page', 'upi details',
    case when coalesce((select upi_id from settings), '') = ''
           or coalesce((select upi_name from settings), '') = ''
      then 'STOP — upi_id / upi_name empty, nobody can pay'
      else 'OK — ' || (select upi_id from settings) end
  union all select 61, '6 · payment page', 'qr amount',
    case when (select qr_amount from settings) is null then 'OK — no fixed amount on the QR'
         when (select qr_amount from settings) = (select entry_fee from lg)
           then 'OK — matches the entry fee'
         else 'CHECK — QR says ' || (select qr_amount::text from settings)
              || ' but the fee is ' || (select entry_fee::text from lg)
              || '. The QR stays hidden until they agree.' end
)
select section, item, detail from rows order by n, item;
