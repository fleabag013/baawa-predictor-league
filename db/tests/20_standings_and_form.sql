-- Test suite 20: the real league table, and the form guide derived from our own
-- results.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- ---------------------------------------------------------------- 66. the table
do $$
declare res jsonb; r record;
begin
  res := sync_standings(jsonb_build_array(
    jsonb_build_object('club','Arsenal','position',1,'played',10,'won',8,'drawn',1,'lost',1,
                       'goals_for',22,'goals_against',7,'points',25,'crest','http://x/ars.png'),
    jsonb_build_object('club','Everton','position',19,'played',10,'won',2,'drawn',2,'lost',6,
                       'goals_for',8,'goals_against',18,'points',-2,'crest','http://x/eve.png')
  ));
  assert (res->>'applied')::int = 2,
    format('66a FAILED: applied %s rows, expected 2', res->>'applied');

  select * into r from pl_standings where club = 'Arsenal';
  assert r.goal_difference = 15,
    format('66a FAILED: goal difference stored as %s, expected 15', r.goal_difference);
  raise notice 'ok   66a a table is stored and goal difference is derived';

  -- 66b. the reason this comes from the feed at all. A points total lower than
  -- won*3 + drawn is a deduction, and nothing in our fixture list records one —
  -- computing the table ourselves would show Everton on 8 points, not -2.
  select * into r from pl_standings where club = 'Everton';
  assert r.points = -2, format('66b FAILED: points stored as %s', r.points);
  assert r.points < (r.won * 3 + r.drawn),
    '66b FAILED: a deducted total was silently recomputed from results';
  raise notice 'ok   66b a points deduction survives, because the table is not derived';

  -- 66c. a crest missing from one payload must not blank the stored one
  res := sync_standings(jsonb_build_array(
    jsonb_build_object('club','Arsenal','position',1,'played',11,'won',9,'drawn',1,'lost',1,
                       'goals_for',25,'goals_against',7,'points',28),
    jsonb_build_object('club','Everton','position',19,'played',11,'won',2,'drawn',2,'lost',7,
                       'goals_for',8,'goals_against',21,'points',-2)
  ));
  select * into r from pl_standings where club = 'Arsenal';
  assert r.crest = 'http://x/ars.png', '66c FAILED: a payload without a crest blanked the stored one';
  assert r.played = 11, '66c FAILED: the row was not updated';
  raise notice 'ok   66c a later payload updates the row without losing the crest';

  raise notice '== 66. the table is stored as the league publishes it';
end $$;

-- ---------------------------------------------------------------- 67. replacement
do $$
declare res jsonb; n integer;
begin
  -- 67a. a club that drops out of the payload drops out of the table. Without
  -- this, last season's relegated three sit in the table all year.
  res := sync_standings(jsonb_build_array(
    jsonb_build_object('club','Arsenal','position',1,'played',11,'won',9,'drawn',1,'lost',1,
                       'goals_for',25,'goals_against',7,'points',28)
  ));
  assert (res->>'removed')::int = 1,
    format('67a FAILED: removed %s rows, expected 1', res->>'removed');
  select count(*) into n from pl_standings where club = 'Everton';
  assert n = 0, '67a FAILED: a club absent from the payload stayed in the table';
  raise notice 'ok   67a a club missing from the payload is dropped';

  -- 67b. THE dangerous case. A feed hiccup returning [] must not wipe the table
  -- and leave the app showing an empty league until the next successful call.
  res := sync_standings('[]'::jsonb);
  assert (res->>'removed')::int = 0, '67b FAILED: an empty payload deleted rows';
  select count(*) into n from pl_standings;
  assert n = 1, format('67b FAILED: the table has %s rows after an empty payload', n);
  raise notice 'ok   67b an empty payload changes nothing at all';

  res := sync_standings(null);
  assert (res->>'received')::int = 0, '67c FAILED: a null payload was not handled';
  assert (select count(*) from pl_standings) = 1, '67c FAILED: a null payload emptied the table';
  raise notice 'ok   67c a null payload changes nothing either';

  raise notice '== 67. the table can be replaced, but never accidentally emptied';
end $$;

-- ---------------------------------------------------------------- 68. form
begin;
do $$
declare f text; g integer;
begin
  -- Six matches for one club, so the five-game cap is actually exercised, and
  -- alternating home and away, because a form guide that only understands home
  -- matches is wrong for half the season.
  insert into matches (league_id, external_id, gameweek, home, away, kickoff,
                       home_score, away_score, status) values
    (1,'fm1',1,'Formby','Otherton', now() - interval '30 days', 3,0,'finished'),  -- W, oldest
    (1,'fm2',1,'Otherton','Formby',  now() - interval '25 days', 2,0,'finished'), -- L (away)
    (1,'fm3',1,'Formby','Otherton',  now() - interval '20 days', 1,1,'finished'), -- D
    (1,'fm4',1,'Otherton','Formby',  now() - interval '15 days', 0,2,'finished'), -- W (away)
    (1,'fm5',1,'Formby','Otherton',  now() - interval '10 days', 0,1,'finished'), -- L
    (1,'fm6',1,'Otherton','Formby',  now() - interval '5 days',  1,1,'finished'), -- D, newest
    (1,'fm7',2,'Formby','Otherton',  now() + interval '5 days',  null,null,'scheduled');

  select form, games into f, g from club_form where club = 'Formby';
  assert g = 5, format('68a FAILED: %s games counted, expected the cap of 5', g);
  -- newest first: D (fm6), L (fm5), W (fm4), D (fm3), L (fm2). fm1 falls off.
  assert f = 'DLWDL', format('68a FAILED: form reads %s, expected DLWDL', f);
  raise notice 'ok   68a five games, most recent first, home and away both counted';

  -- 68b. the mirror image. Getting this wrong shows both clubs on the same run.
  select form into f from club_form where club = 'Otherton';
  assert f = 'DWLDW',
    format('68b FAILED: the opponent reads %s, expected DWLDW', f);
  raise notice 'ok   68b the opponent''s form is the mirror, not a copy';

  -- 68c. an unplayed fixture must not appear as anything, least of all a loss
  assert (select games from club_form where club = 'Formby') = 5,
    '68c FAILED: a scheduled match was counted in the form guide';
  raise notice 'ok   68c a fixture still to come counts for nothing';

  raise notice '== 68. form is computed from our own results, in the right order';
end $$;
rollback;

-- ---------------------------------------------------------------- 69. cadence and reach
do $$
begin
  update settings set standings_refreshed_at = null;
  assert standings_due() is true, '69a FAILED: a never-fetched table did not ask for a refresh';
  perform mark_standings_refreshed();
  assert standings_due() is false, '69a FAILED: refreshed just now and asked again';
  update settings set standings_refreshed_at = now() - interval '31 minutes';
  assert standings_due() is true, '69a FAILED: a 31-minute-old table was not refreshed';
  raise notice 'ok   69a half-hourly, and the clock is stamped even when nothing changed';

  assert has_table_privilege('authenticated','pl_standings','select'),
    '69b FAILED: players cannot read the league table';
  assert has_table_privilege('anon','pl_standings','select'),
    '69b FAILED: the table is not readable signed out';
  assert not has_table_privilege('authenticated','pl_standings','update'),
    '69c FAILED: a player can rewrite the league table';
  assert not has_function_privilege('authenticated','sync_standings(jsonb)','execute'),
    '69c FAILED: a player can push their own standings';
  raise notice 'ok   69b/c readable by everyone, writable only by the server';

  raise notice '== 69. the table refreshes on a clock and only the server writes it';
end $$;

delete from pl_standings;
update settings set standings_refreshed_at = null;

\echo ''
\echo '  SUITE 20 PASSED'
