-- Test suite 14: what happens when the Premier League moves things around.
--
-- Every case here is one the fixture list actually does to us. Test 42 is the
-- important one: before this migration a rearranged match with a chip on it
-- aborted the WHOLE sync, so a single moved fixture stopped scores, pick sheets
-- and everything else, silently, every 15 minutes.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- ---------------------------------------------------------------- 42. moved gameweek
do $$
declare m bigint; res jsonb; caught text; gw int; n int;
begin
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (1,'sc_move',4,'Fulham','Palace', now() + interval '9 days','scheduled');
  select id into m from matches where external_id='sc_move';

  -- 0032: a chip needs a prediction under it, so the fixture has to include one.
  insert into predictions (match_id, player_id, home_score, away_score)
  values (m,'11111111-1111-1111-1111-111111111111',1,1)
  on conflict (match_id, player_id) do nothing;
  insert into chips (league_id, player_id, gameweek, kind, match_id)
  values (1,'11111111-1111-1111-1111-111111111111',4,'joker',m);

  caught := null;
  begin
    res := sync_matches(jsonb_build_array(jsonb_build_object(
      'external_id','sc_move','gameweek',5,'home','Fulham','away','Palace',
      'kickoff',(now() + interval '30 days')::text,'status','TIMED')));
  exception when others then caught := SQLERRM; end;

  assert caught is null,
    format('42a FAILED: a moved match still aborts the sync — %s', caught);
  raise notice 'ok   42a match moved GW4 -> GW5 with a joker on it -> sync survives';

  select gameweek into gw from matches where id=m;
  assert gw = 5, format('42b FAILED: match did not move, still GW%s', gw);
  raise notice 'ok   42b the match actually moved';

  select count(*) into n from chips where match_id = m;
  assert n = 0, '42c FAILED: the chip survived into a gameweek it does not belong to';
  assert (res->>'chips_dropped')::int = 1,
    format('42c FAILED: reported %s chips dropped, expected 1', res->>'chips_dropped');
  assert (res->>'moved_gameweek')::int = 1, '42c FAILED: the move was not reported';
  raise notice 'ok   42c the chip is dropped and REPORTED, not silently lost';

  -- The prediction travels with the match: a scoreline guess is still a
  -- scoreline guess whichever week it is played.
  raise notice '== 42. a rearranged fixture no longer takes the whole sync down with it';
end $$;

-- ---------------------------------------------------------------- 43. one bad match
do $$
declare res jsonb; m bigint;
begin
  -- A moved match sits in the same payload as ordinary ones. The ordinary ones
  -- must still land — that is the difference between one hiccup and an outage.
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (1,'sc_a',4,'Leeds','Burnley', now() + interval '8 days','scheduled'),
         (1,'sc_b',4,'Wolves','Brighton', now() + interval '8 days','scheduled');
  select id into m from matches where external_id='sc_a';
  insert into predictions (match_id, player_id, home_score, away_score)
  values (m,'22222222-2222-2222-2222-222222222222',1,1)
  on conflict (match_id, player_id) do nothing;
  insert into chips (league_id, player_id, gameweek, kind, match_id)
  values (1,'22222222-2222-2222-2222-222222222222',4,'wildcard',m);

  res := sync_matches(jsonb_build_array(
    jsonb_build_object('external_id','sc_a','gameweek',5,'home','Leeds','away','Burnley',
      'kickoff',(now() + interval '31 days')::text,'status','TIMED'),
    jsonb_build_object('external_id','sc_b','gameweek',4,'home','Wolves','away','Brighton',
      'kickoff',(now() + interval '8 days')::text,'home_score',2,'away_score',0,'status','FINISHED')
  ));

  assert (select status from matches where external_id='sc_b') = 'finished',
    '43 FAILED: an unrelated result was lost because another match moved';
  raise notice 'ok   43 unrelated matches in the same payload still applied';
  raise notice '== 43. one rearranged fixture no longer costs every other result';
end $$;

-- ---------------------------------------------------------------- 44. AWARDED
do $$
declare m bigint; pts int;
begin
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (1,'sc_awd',4,'Chelsea','Everton', now() - interval '2 days','scheduled');
  select id into m from matches where external_id='sc_awd';
  insert into predictions (match_id, player_id, home_score, away_score)
  values (m,'11111111-1111-1111-1111-111111111111',3,0);

  perform sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','sc_awd','gameweek',4,'home','Chelsea','away','Everton',
    'kickoff',(now() - interval '2 days')::text,
    'home_score',3,'away_score',0,'status','AWARDED')));

  assert (select status from matches where id=m) = 'finished',
    format('44a FAILED: AWARDED stored as %s — a real result that never scores',
           (select status from matches where id=m));
  raise notice 'ok   44a AWARDED (a forfeit) -> finished';

  perform recalculate_scores(1);
  select points into pts from predictions where match_id=m;
  assert pts = 5, format('44b FAILED: an awarded 3-0 scored %s, expected 5', pts);
  raise notice 'ok   44b and it scores like any other result';
  raise notice '== 44. AWARDED is a result, not a fixture waiting to happen';
end $$;

-- ---------------------------------------------------------------- 45. postponed
do $$
declare r record; found boolean := false;
begin
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (1,'sc_off',6,'Villa','Spurs', now() + interval '3 days','postponed');

  set local role authenticated;
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111', true);
  for r in select gameweek, matches from pick_status
            where league_id = 1 and gameweek = 6 loop
    found := true;
    assert r.matches = 0,
      format('45 FAILED: GW6 counts %s matches, but its only match is postponed', r.matches);
  end loop;
  reset role;
  raise notice 'ok   45 a postponed match is not chased as an owed pick';
  raise notice '== 45. nobody is nagged about a game that is not being played';
end $$;

-- ---------------------------------------------------------------- 46. pinning
do $$
declare m bigint; res jsonb; gw int; caught boolean;
begin
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (1,'sc_pin',4,'Arsenal','Leeds', now() + interval '9 days','scheduled');
  select id into m from matches where external_id='sc_pin';

  set local role authenticated;
  perform set_config('request.jwt.claim.sub','f0000000-0000-0000-0000-00000000000a', true);
  res := admin_move_match(m, 7);
  assert (res->>'to_gameweek')::int = 7, '46a FAILED: move not applied';
  reset role;

  select gameweek into gw from matches where id=m;
  assert gw = 7, format('46a FAILED: match is GW%s, expected 7', gw);
  raise notice 'ok   46a admin moved a match to GW7, into %', res->>'league';

  -- THE point of pinning: the next sync must not drag it back.
  perform sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','sc_pin','gameweek',4,'home','Arsenal','away','Leeds',
    'kickoff',(now() + interval '9 days')::text,'status','TIMED')));
  select gameweek into gw from matches where id=m;
  assert gw = 7,
    '46b FAILED: the feed undid the admin''s move — a manual fix that lasts 15 minutes is not a fix';
  raise notice 'ok   46b the next sync does NOT drag it back to GW4';

  -- but the feed still owns everything else about it
  perform sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','sc_pin','gameweek',4,'home','Arsenal','away','Leeds',
    'kickoff',(now() + interval '9 days')::text,
    'home_score',1,'away_score',1,'status','FINISHED')));
  assert (select status from matches where id=m) = 'finished',
    '46c FAILED: pinning also froze the score, which it must not';
  raise notice 'ok   46c pinning holds the gameweek only — scores still sync';

  -- unpin hands it back
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','f0000000-0000-0000-0000-00000000000a', true);
  perform admin_unpin_match(m);
  reset role;
  perform sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','sc_pin','gameweek',4,'home','Arsenal','away','Leeds',
    'kickoff',(now() + interval '9 days')::text,'status','TIMED')));
  select gameweek into gw from matches where id=m;
  assert gw = 4, format('46d FAILED: unpinned match stayed at GW%s', gw);
  raise notice 'ok   46d unpinned -> the feed owns it again';

  -- non-admins cannot move matches between leagues
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111', true);
  caught := false;
  begin
    perform admin_move_match(m, 9);
  exception when insufficient_privilege then caught := true; end;
  assert caught, '46e FAILED: a player moved a match into another league';
  reset role;
  raise notice 'ok   46e non-admin moving a match -> denied';

  raise notice '== 46. an admin can re-home a fixture, and the feed will not undo it';
end $$;

\echo ''
\echo '  SUITE 14 PASSED'
