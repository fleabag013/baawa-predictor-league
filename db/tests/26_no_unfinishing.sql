-- Test suite 26: a lagging feed may not un-finish a match.
--
-- The live failure this pins down: four of Saturday's matches held real scores
-- while their status had been reverted to 'scheduled', so recalculate_scores()
-- — which only looks at finished matches — never gave anybody their points.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- ------------------------------------------------- 88. finality is not reversible by lag
begin;
delete from matches where gameweek = 13;
do $$
declare lg bigint; st text; hs int;
begin
  select id into lg from leagues where 13 between first_gw and last_gw;

  -- A finished match, exactly as a good tick would leave it.
  perform sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','unf_a', 'gameweek',13, 'home','Liverpool', 'away','Nottingham',
    'kickoff', (now() - interval '1 day')::text,
    'home_score','2', 'away_score','2', 'status','FINISHED')));
  select status into st from matches where external_id = 'unf_a';
  assert st = 'finished', format('88a FAILED: first sync left status %s', st);
  raise notice 'ok   88a a finished result lands as finished';

  -- The next tick, with football-data.org still saying TIMED and no score.
  -- This is the exact payload that caused the bug.
  perform sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','unf_a', 'gameweek',13, 'home','Liverpool', 'away','Nottingham',
    'kickoff', (now() - interval '1 day')::text,
    'status','TIMED')));
  select status, home_score into st, hs from matches where external_id = 'unf_a';
  assert st = 'finished',
    format('88b FAILED: a lagging feed reverted a finished match to %s', st);
  assert hs = 2, format('88b FAILED: the score was lost too (%s)', hs);
  raise notice 'ok   88b a lagging tick cannot revert it, and the score survives';

  -- The whole point of the bug: an un-finished match scores nobody.
  perform sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','unf_a', 'gameweek',13, 'home','Liverpool', 'away','Nottingham',
    'kickoff', (now() - interval '1 day')::text,
    'home_score','2','away_score','2','status','IN_PLAY')));
  select status into st from matches where external_id = 'unf_a';
  assert st = 'finished', format('88c FAILED: IN_PLAY reverted a finished match to %s', st);
  raise notice 'ok   88c nor can a stray IN_PLAY';

  raise notice '== 88. once finished, only a decision un-finishes it';
end $$;
rollback;

-- ------------------------------------------------- 89. a real decision still gets through
begin;
delete from matches where gameweek = 13;
do $$
declare lg bigint; st text;
begin
  select id into lg from leagues where 13 between first_gw and last_gw;

  perform sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','unf_b', 'gameweek',13, 'home','Everton', 'away','Fulham',
    'kickoff', (now() - interval '1 day')::text,
    'home_score','1','away_score','0','status','FINISHED')));

  -- A result voided by the league is a decision, not lag, and must apply —
  -- otherwise a finished match could never be undone at all.
  perform sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','unf_b', 'gameweek',13, 'home','Everton', 'away','Fulham',
    'kickoff', (now() - interval '1 day')::text,
    'status','CANCELLED')));
  select status into st from matches where external_id = 'unf_b';
  assert st = 'postponed',
    format('89a FAILED: a cancellation was ignored, status is %s', st);
  raise notice 'ok   89a a cancellation still un-finishes a match';

  -- And an ordinary scheduled match is untouched by any of this.
  perform sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','unf_c', 'gameweek',13, 'home','Leeds', 'away','Brentford',
    'kickoff', (now() + interval '2 days')::text, 'status','TIMED')));
  select status into st from matches where external_id = 'unf_c';
  assert st = 'scheduled', format('89b FAILED: a future fixture came out as %s', st);

  perform sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','unf_c', 'gameweek',13, 'home','Leeds', 'away','Brentford',
    'kickoff', (now() + interval '2 days')::text, 'status','IN_PLAY')));
  select status into st from matches where external_id = 'unf_c';
  assert st = 'live', format('89b FAILED: a kick-off did not move it to live (%s)', st);
  raise notice 'ok   89b scheduled -> live -> finished still works normally';

  raise notice '== 89. the guard only blocks going backwards';
end $$;
rollback;

-- ------------------------------------------------- 90. and the points actually arrive
begin;
delete from matches where gameweek = 13;
do $$
declare lg bigint; mid bigint; pid uuid; pts int;
begin
  select id into lg from leagues where 13 between first_gw and last_gw;
  select id into pid from players where pending_delete_at is null limit 1;

  perform sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','unf_d', 'gameweek',13, 'home','Tottenham', 'away','Newcastle',
    'kickoff', (now() - interval '1 day')::text, 'status','TIMED')));
  select id into mid from matches where external_id = 'unf_d';

  insert into predictions (match_id, player_id, home_score, away_score)
  values (mid, pid, 0, 2)
  on conflict (match_id, player_id) do update
    set home_score = 0, away_score = 2;

  -- The stuck state, reproduced exactly: score present, status 'scheduled'.
  update matches set home_score = 0, away_score = 2 where id = mid;
  perform recalculate_scores(lg);
  select points into pts from predictions where match_id = mid and player_id = pid;
  assert pts = 0, format('90a FAILED: an unfinished match scored %s', pts);
  raise notice 'ok   90a reproduced: a right answer on a stuck match scores nothing';

  -- The repair this migration performs.
  update matches
     set status = 'finished'
   where status = 'scheduled' and home_score is not null and away_score is not null
     and kickoff < now() - interval '3 hours';
  perform recalculate_scores(lg);
  select points into pts from predictions where match_id = mid and player_id = pid;
  assert pts = 5, format('90b FAILED: after the repair the exact score paid %s, expected 5', pts);
  raise notice 'ok   90b after the repair the exact score pays 5';

  raise notice '== 90. the repair turns a stranded result into points';
end $$;
rollback;

\echo ''
\echo '  SUITE 26 PASSED'
