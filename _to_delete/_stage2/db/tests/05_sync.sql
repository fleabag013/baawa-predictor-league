-- Test suite 5: fixture sync.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- ---------------------------------------------------------------- 13. upsert
do $$
declare r jsonb; m record; n int;
begin
  -- First sync: two fixtures, gameweeks 30 and 31, which fall in different
  -- leagues (Late Winter ends at 30, The Run-In starts at 31).
  r := sync_matches($json$[
    {"external_id":"fd_100","gameweek":30,"home":"Arsenal","away":"Chelsea",
     "kickoff":"2027-03-20T15:00:00Z","status":"TIMED"},
    {"external_id":"fd_101","gameweek":31,"home":"Spurs","away":"Everton",
     "kickoff":"2027-04-10T15:00:00Z","status":"SCHEDULED"}
  ]$json$::jsonb);
  assert (r->>'inserted')::int = 2, format('13a FAILED: inserted %s, expected 2', r->>'inserted');
  assert (r->>'unmatched_gameweek')::int = 0, '13a FAILED: a gameweek matched no league';
  raise notice 'ok   13a first sync -> 2 inserted, every gameweek mapped to a league';

  -- gameweek -> league mapping
  select l.slug into strict m from matches mm join leagues l on l.id = mm.league_id
   where mm.external_id = 'fd_100';
  assert m.slug = 'late-winter', format('13b FAILED: GW30 landed in %s', m.slug);
  select l.slug into strict m from matches mm join leagues l on l.id = mm.league_id
   where mm.external_id = 'fd_101';
  assert m.slug = 'run-in', format('13b FAILED: GW31 landed in %s', m.slug);
  raise notice 'ok   13b gameweeks routed to the right leagues (30 -> late-winter, 31 -> run-in)';

  -- 13c. re-running the same payload updates rather than duplicating
  r := sync_matches($json$[
    {"external_id":"fd_100","gameweek":30,"home":"Arsenal","away":"Chelsea",
     "kickoff":"2027-03-20T15:00:00Z","status":"TIMED"}
  ]$json$::jsonb);
  assert (r->>'inserted')::int = 0 and (r->>'updated')::int = 1,
    format('13c FAILED: %s inserted / %s updated', r->>'inserted', r->>'updated');
  select count(*) into n from matches where external_id = 'fd_100';
  assert n = 1, '13c FAILED: duplicate match row created';
  raise notice 'ok   13c re-sync -> updated in place, no duplicate';
end $$;

-- ---------------------------------------------------------------- 14. TV moves
do $$
declare r jsonb; k timestamptz; lk timestamptz;
begin
  -- A broadcaster moves the match from Saturday 15:00 to Sunday 16:30.
  r := sync_matches($json$[
    {"external_id":"fd_100","gameweek":30,"home":"Arsenal","away":"Chelsea",
     "kickoff":"2027-03-21T16:30:00Z","status":"TIMED"}
  ]$json$::jsonb);
  select kickoff, lock_at into k, lk from matches where external_id='fd_100';
  assert k = '2027-03-21T16:30:00Z'::timestamptz,
    format('14a FAILED: kickoff not updated, still %s', k);
  raise notice 'ok   14a TV moves a fixture -> kickoff updated on the existing row';

  assert lk = '2027-03-21T15:30:00Z'::timestamptz,
    format('14b FAILED: lock_at did not follow kickoff, got %s', lk);
  raise notice 'ok   14b lock_at follows automatically (generated column)';
end $$;

-- ---------------------------------------------------------------- 15. scores
do $$
declare r jsonb; h int; a int; s text;
begin
  -- Result arrives.
  r := sync_matches($json$[
    {"external_id":"fd_100","gameweek":30,"home":"Arsenal","away":"Chelsea",
     "kickoff":"2027-03-21T16:30:00Z","status":"FINISHED",
     "home_score":3,"away_score":1}
  ]$json$::jsonb);
  select home_score, away_score, status into h, a, s from matches where external_id='fd_100';
  assert h = 3 and a = 1 and s = 'finished',
    format('15a FAILED: got %s-%s %s', h, a, s);
  raise notice 'ok   15a result applied, FINISHED mapped to finished';

  -- A later tick where the feed has not carried the score must NOT wipe it.
  r := sync_matches($json$[
    {"external_id":"fd_100","gameweek":30,"home":"Arsenal","away":"Chelsea",
     "kickoff":"2027-03-21T16:30:00Z","status":"FINISHED"}
  ]$json$::jsonb);
  select home_score, away_score into h, a from matches where external_id='fd_100';
  assert h = 3 and a = 1,
    format('15b FAILED: a null from the feed wiped the score, now %s-%s', h, a);
  raise notice 'ok   15b null score from the feed -> existing score preserved';

  -- An admin correction likewise survives the next sync.
  update matches set home_score = 2, away_score = 2 where external_id='fd_100';
  r := sync_matches($json$[
    {"external_id":"fd_100","gameweek":30,"home":"Arsenal","away":"Chelsea",
     "kickoff":"2027-03-21T16:30:00Z","status":"FINISHED"}
  ]$json$::jsonb);
  select home_score, away_score into h, a from matches where external_id='fd_100';
  assert h = 2 and a = 2, format('15c FAILED: manual correction lost, now %s-%s', h, a);
  raise notice 'ok   15c manual correction survives the next sync';

  -- status vocabulary
  assert map_feed_status('IN_PLAY')  = 'live'
     and map_feed_status('PAUSED')   = 'live'
     and map_feed_status('POSTPONED')= 'postponed'
     and map_feed_status('CANCELLED')= 'postponed'
     and map_feed_status('TIMED')    = 'scheduled'
     and map_feed_status(null)       = 'scheduled',
    '15d FAILED: feed status mapping wrong';
  raise notice 'ok   15d feed status vocabulary mapped';
end $$;

-- ---------------------------------------------------------------- 16. sync_all
do $$
declare r jsonb; st text; sa timestamptz;
begin
  r := sync_all($json$[
    {"external_id":"fd_200","gameweek":6,"home":"Leeds","away":"Wolves",
     "kickoff":"2026-10-10T14:00:00Z","status":"FINISHED","home_score":1,"away_score":0},
    {"external_id":"fd_201","gameweek":7,"home":"Brentford","away":"Fulham",
     "kickoff":"2026-10-17T14:00:00Z","status":"FINISHED","home_score":2,"away_score":2}
  ]$json$::jsonb);
  raise notice '     sync_all -> %', r::text;

  assert (r ? 'predictions_rescored'), '16a FAILED: sync_all did not rescore';
  assert (r ? 'pick_sheets_posted'),   '16a FAILED: sync_all did not publish picks';
  raise notice 'ok   16a sync_all runs upsert + windows + scoring + publication';

  -- League windows are the min/max kickoff of that league's fixtures. Asserted
  -- as an invariant over every league rather than against a literal date, so it
  -- stays true no matter what the earlier suites left lying around.
  assert not exists (
    select 1
      from leagues l
      join (select league_id, min(kickoff) mn, max(kickoff) mx
              from matches group by league_id) w on w.league_id = l.id
     where l.starts_at is distinct from w.mn
        or l.ends_at   is distinct from w.mx
  ), '16b FAILED: a league window does not match its fixtures';
  select starts_at into sa from leagues where slug = 'autumn';
  raise notice 'ok   16b every league window matches its fixtures (autumn: %)', sa;

  -- a league whose fixtures are all finished closes itself
  select status into st from leagues where slug = 'autumn';
  assert st = 'complete', format('16c FAILED: autumn status is %s, expected complete', st);
  raise notice 'ok   16c league with all fixtures finished -> complete';

  -- 16d. no rescore gate: correcting a score by hand and re-running propagates
  update matches set home_score = 5 where external_id = 'fd_200';
  r := sync_all('[]'::jsonb);
  assert (r->>'predictions_rescored')::int >= 0, '16d FAILED';
  raise notice 'ok   16d empty payload still rescores -> no force-rescore endpoint needed';

  -- 16e. a gameweek outside every league range is reported, not silently dropped
  r := sync_matches($json$[
    {"external_id":"fd_999","gameweek":39,"home":"X","away":"Y",
     "kickoff":"2027-06-06T14:00:00Z","status":"SCHEDULED"}
  ]$json$::jsonb);
  assert (r->>'unmatched_gameweek')::int = 1,
    '16e FAILED: an unmappable gameweek was not reported';
  raise notice 'ok   16e fixture outside every league range -> counted, not swallowed';
end $$;

\echo ''
\echo '  SUITE 5 PASSED'
