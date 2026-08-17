-- Test suite 11: the ESPN score fallback.
\set ON_ERROR_STOP on
set client_min_messages = notice;

insert into matches (league_id, external_id, gameweek, home, away, kickoff, status) values
  (1,'fb_a',30,'Arsenal','Coventry City', now() - interval '2 days','scheduled'),
  (1,'fb_b',30,'Spurs','Everton',         now() - interval '2 days','scheduled'),
  (1,'fb_c',30,'Chelsea','Fulham',        now() - interval '2 days', 'finished');
update matches set home_score = 9, away_score = 9 where external_id = 'fb_c';

-- ---------------------------------------------------------------- 31. fills gaps
do $$
declare r jsonb; h int; a int; s text;
begin
  -- ESPN naming differs from football-data's, and its kickoff is a few minutes
  -- off. Both are normal, and both must still match.
  r := sync_espn_scores(json_build_array(
    json_build_object('home','Arsenal','away','Coventry',
      'kickoff', (now() - interval '2 days' + interval '7 minutes')::text,
      'home_score', 3, 'away_score', 1, 'status','FINISHED'),
    json_build_object('home','Tottenham Hotspur','away','Everton FC',
      'kickoff', (now() - interval '2 days')::text,
      'home_score', 0, 'away_score', 2, 'status','FINISHED'),
    json_build_object('home','Chelsea','away','Fulham',
      'kickoff', (now() - interval '2 days')::text,
      'home_score', 1, 'away_score', 1, 'status','FINISHED')
  )::jsonb);
  raise notice '     %', r::text;

  select home_score, away_score, status into h, a, s from matches where external_id='fb_a';
  assert h = 3 and a = 1 and s = 'finished',
    format('31a FAILED: Arsenal match got %s-%s %s', h, a, s);
  raise notice 'ok   31a fills in a missing score despite a shortened team name';

  select home_score, away_score into h, a from matches where external_id='fb_b';
  assert h = 0 and a = 2, format('31b FAILED: Spurs match got %s-%s', h, a);
  raise notice 'ok   31b matches "Tottenham Hotspur" to "Spurs" and "Everton FC" to "Everton"';

  -- the one that already had a score must be untouched
  select home_score, away_score into h, a from matches where external_id='fb_c';
  assert h = 9 and a = 9,
    format('31c FAILED: overwrote an existing score, now %s-%s', h, a);
  raise notice 'ok   31c existing score untouched — a manual correction survives';

  assert (r->>'filled_in')::int = 2, format('31d FAILED: filled_in = %s', r->>'filled_in');
  raise notice 'ok   31d reported exactly 2 filled in';
end $$;

-- ---------------------------------------------------------------- 32. safety
do $$
declare r jsonb; n int;
begin
  -- Re-running changes nothing: every match now has a score.
  r := sync_espn_scores(json_build_array(
    json_build_object('home','Arsenal','away','Coventry',
      'kickoff', (now() - interval '2 days')::text,
      'home_score', 5, 'away_score', 5, 'status','FINISHED')
  )::jsonb);
  assert (r->>'filled_in')::int = 0, '32a FAILED: re-run overwrote a score';
  raise notice 'ok   32a idempotent — a second run fills in nothing';

  -- An unfinished ESPN row must be ignored even where we have no score.
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
    values (1,'fb_d',30,'Leeds','Wolves', now() - interval '1 day','scheduled');
  r := sync_espn_scores(json_build_array(
    json_build_object('home','Leeds','away','Wolves',
      'kickoff', (now() - interval '1 day')::text,
      'home_score', 1, 'away_score', 0, 'status','IN_PLAY')
  )::jsonb);
  select count(*) into n from matches where external_id='fb_d' and home_score is not null;
  assert n = 0, '32b FAILED: took a score from a match still in play';
  raise notice 'ok   32b in-play match ignored — only finished results are trusted';

  -- A match months away must not be matched by name alone.
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
    values (1,'fb_e',31,'Arsenal','Coventry City', now() + interval '120 days','scheduled');
  r := sync_espn_scores(json_build_array(
    json_build_object('home','Arsenal','away','Coventry',
      'kickoff', (now() - interval '2 days')::text,
      'home_score', 7, 'away_score', 0, 'status','FINISHED')
  )::jsonb);
  select count(*) into n from matches where external_id='fb_e' and home_score is not null;
  assert n = 0, '32c FAILED: applied a result to the reverse fixture 4 months away';
  raise notice 'ok   32c reverse fixture months later -> not matched (±3 day window)';

  raise notice '== 31-32. ESPN fallback: fills gaps, never clobbers, never guesses';
end $$;

\echo ''
\echo '  SUITE 11 PASSED'
