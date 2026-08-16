-- =============================================================================
-- Migration 0005 — fixture sync
--
-- The API route fetches from football-data.org and hands the whole fixture list
-- to sync_matches() as JSON. Everything else — which league a gameweek belongs
-- to, what counts as finished, when to rescore — happens here, next to the
-- schema, rather than in a serverless function nobody re-reads.
--
-- ON THE WORLD CUP'S 90-MINUTE / ESPN FALLBACK: not ported, deliberately.
-- That code exists because football-data.org leaves `regularTime` null for hours
-- after an EXTRA-TIME match, so the naive fallback to `fullTime` silently scored
-- knockouts on the after-extra-time result (it got two R32 matches wrong). It is
-- gated on KNOCKOUT_MATCHDAYS = R32/R16/QF/SF/3RD/Final.
-- The Premier League has no extra time and no penalties. Every match ends at 90
-- minutes, `regularTime` and `fullTime` never disagree, and that gate can never
-- open. Porting it would mean carrying ~100 lines of subtle code that cannot
-- execute and cannot be exercised by any test. The ±1-day ESPN date-window
-- insight is preserved as a comment in the API route, since it still applies to
-- any date-keyed ESPN query.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Map football-data.org's status vocabulary onto ours.
-- SCHEDULED / TIMED -> scheduled, IN_PLAY / PAUSED -> live,
-- FINISHED -> finished, POSTPONED / SUSPENDED / CANCELLED -> postponed.
-- -----------------------------------------------------------------------------

create or replace function map_feed_status(p_status text)
returns text
language sql
immutable
as $$
  select case upper(coalesce(p_status,''))
    when 'IN_PLAY'   then 'live'
    when 'PAUSED'    then 'live'
    when 'FINISHED'  then 'finished'
    when 'POSTPONED' then 'postponed'
    when 'SUSPENDED' then 'postponed'
    when 'CANCELLED' then 'postponed'
    when 'CANCELED'  then 'postponed'
    else 'scheduled'
  end;
$$;

-- -----------------------------------------------------------------------------
-- sync_matches(jsonb) — idempotent upsert of the whole fixture list.
--
-- Expects an array of:
--   { external_id, gameweek, home, away, home_logo, away_logo,
--     kickoff (ISO), home_score, away_score, status }
--
-- Two deliberate choices:
--   * kickoff is ALWAYS taken from the feed. Fixtures are currently sitting at
--     provisional Saturday-15:00 slots and TV selection will move them; a sync
--     that only inserted new rows would leave every moved match at the wrong
--     time, and lock_at with it.
--   * scores are COALESCEd, never overwritten with null. A feed that has not
--     caught up yet must not wipe a score, and a manual correction survives
--     until the feed carries a real value of its own.
-- -----------------------------------------------------------------------------

create or replace function sync_matches(p_matches jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  -- CTEs throughout rather than temp tables: sync_matches() can be called more
  -- than once inside a single transaction, and a temp table with ON COMMIT DROP
  -- survives until the transaction ends, so the second call would collide.
  with incoming as (
    select
      x->>'external_id'                    as external_id,
      (x->>'gameweek')::integer            as gameweek,
      x->>'home'                           as home,
      x->>'away'                           as away,
      nullif(x->>'home_logo','')           as home_logo,
      nullif(x->>'away_logo','')           as away_logo,
      (x->>'kickoff')::timestamptz         as kickoff,
      nullif(x->>'home_score','')::integer as home_score,
      nullif(x->>'away_score','')::integer as away_score,
      map_feed_status(x->>'status')        as status
    from jsonb_array_elements(p_matches) x
    where x->>'external_id' is not null
      and x->>'gameweek'    is not null
      and x->>'kickoff'     is not null
  ),
  resolved as (
    select i.*, l.id as league_id
      from incoming i
      join leagues l on i.gameweek between l.first_gw and l.last_gw
  ),
  ins as (
    insert into matches as m
      (league_id, external_id, gameweek, home, away,
       home_logo, away_logo, kickoff, home_score, away_score, status)
    select league_id, external_id, gameweek, home, away,
           home_logo, away_logo, kickoff, home_score, away_score, status
      from resolved
    on conflict (external_id) do update set
      league_id  = excluded.league_id,
      gameweek   = excluded.gameweek,
      home       = excluded.home,
      away       = excluded.away,
      home_logo  = coalesce(excluded.home_logo,  m.home_logo),
      away_logo  = coalesce(excluded.away_logo,  m.away_logo),
      kickoff    = excluded.kickoff,
      home_score = coalesce(excluded.home_score, m.home_score),
      away_score = coalesce(excluded.away_score, m.away_score),
      status     = excluded.status
    returning (xmax = 0) as was_insert
  ),
  agg as (
    select count(*)                                as applied,
           count(*) filter (where was_insert)      as inserted,
           count(*) filter (where not was_insert)  as updated
      from ins
  )
  select jsonb_build_object(
           'received', (select count(*) from incoming),
           'applied',  agg.applied,
           'inserted', agg.inserted,
           'updated',  agg.updated,
           -- A fixture whose gameweek falls outside every league range. Should
           -- be zero; if not, a league's first_gw/last_gw is wrong.
           'unmatched_gameweek', (select count(*) from incoming) - agg.applied
         )
    into v_result
    from agg;

  return v_result;
end;
$$;

-- -----------------------------------------------------------------------------
-- Refresh the cached league windows from the real fixture list.
-- leagues.starts_at doubles as the entry deadline, so this must run after every
-- sync — a fixture moved earlier moves the deadline with it.
-- -----------------------------------------------------------------------------

create or replace function refresh_league_windows()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare v_rows integer;
begin
  update leagues l
     set starts_at = w.first_kick,
         ends_at   = w.last_kick
    from (
      select league_id, min(kickoff) as first_kick, max(kickoff) as last_kick
        from matches group by league_id
    ) w
   where w.league_id = l.id
     and (l.starts_at is distinct from w.first_kick
       or l.ends_at   is distinct from w.last_kick);
  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;

-- -----------------------------------------------------------------------------
-- sync_all(jsonb) — the whole cron tick in one call.
--
-- Note what is NOT here: any "did anything change" gate. The World Cup skipped
-- scoring unless a match row had changed, so manual corrections never
-- propagated and needed a separate force-rescore endpoint. recalculate_scores()
-- is idempotent, so it simply runs every time.
-- -----------------------------------------------------------------------------

create or replace function sync_all(p_matches jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sync    jsonb;
  v_windows integer;
  v_scored  integer := 0;
  v_posted  integer;
  l         record;
begin
  v_sync    := sync_matches(p_matches);
  v_windows := refresh_league_windows();

  for l in select id from leagues loop
    v_scored := v_scored + recalculate_scores(l.id);
  end loop;

  v_posted := publish_locked_picks();

  update leagues set status = 'active'
   where status in ('upcoming','open') and starts_at <= now();
  update leagues set status = 'complete'
   where status = 'active'
     and not exists (
       select 1 from matches m
        where m.league_id = leagues.id and m.status <> 'finished'
     );

  return v_sync
      || jsonb_build_object(
           'league_windows_refreshed', v_windows,
           'predictions_rescored',     v_scored,
           'pick_sheets_posted',       v_posted
         );
end;
$$;

revoke execute on function sync_matches(jsonb), sync_all(jsonb),
                          refresh_league_windows()
  from authenticated, anon, public;
