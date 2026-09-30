-- Test suite 15: a moved match arrives clean, and the new prize split.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- ---------------------------------------------------------------- 47. unplayed move
do $$
declare m bigint; res jsonb; n int;
begin
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (1,'mv_future',4,'Brentford','Wolves', now() + interval '9 days','scheduled');
  select id into m from matches where external_id='mv_future';

  insert into predictions (match_id, player_id, home_score, away_score) values
    (m,'11111111-1111-1111-1111-111111111111',2,1),
    (m,'22222222-2222-2222-2222-222222222222',0,0);
  insert into chips (league_id, player_id, gameweek, kind, match_id)
  values (1,'11111111-1111-1111-1111-111111111111',4,'joker',m);

  res := sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','mv_future','gameweek',5,'home','Brentford','away','Wolves',
    'kickoff',(now() + interval '30 days')::text,'status','TIMED')));

  select count(*) into n from predictions where match_id = m;
  assert n = 0, format('47a FAILED: %s predictions survived onto a match in another league', n);
  assert (res->>'picks_cleared')::int = 2,
    format('47a FAILED: reported %s picks cleared, expected 2', res->>'picks_cleared');
  raise notice 'ok   47a unplayed match moves -> every pick cleared, and reported';

  select count(*) into n from chips where match_id = m;
  assert n = 0, '47b FAILED: a chip survived the move';
  raise notice 'ok   47b chips cleared too';

  assert (select moved_from from matches where id=m) = 4
     and (select moved_at from matches where id=m) is not null,
    '47c FAILED: the move was not recorded, so no banner can be shown';
  raise notice 'ok   47c move recorded (moved_from=4) for the banner';

  raise notice '== 47. a rearranged fixture arrives in its new league with nobody''s picks on it';
end $$;

-- ---------------------------------------------------------------- 48. played move
do $$
declare m bigint; n int; pts int;
begin
  insert into matches (league_id, external_id, gameweek, home, away, kickoff,
                       home_score, away_score, status)
  values (1,'mv_done',4,'Chelsea','Leeds', now() - interval '3 days',2,1,'finished');
  select id into m from matches where external_id='mv_done';
  insert into predictions (match_id, player_id, home_score, away_score)
  values (m,'11111111-1111-1111-1111-111111111111',2,1);
  perform recalculate_scores(1);
  select points into pts from predictions where match_id=m;
  assert pts = 5, format('48 setup FAILED: expected 5 points, got %s', pts);

  perform sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','mv_done','gameweek',5,'home','Chelsea','away','Leeds',
    'kickoff',(now() - interval '3 days')::text,
    'home_score',2,'away_score',1,'status','FINISHED')));

  -- THE guard. Renumbering a finished fixture must not rewrite a settled table.
  select count(*) into n from predictions where match_id = m;
  assert n = 1, '48a FAILED: a PLAYED match was cleared — settled scores erased';
  select points into pts from predictions where match_id=m;
  assert pts = 5, format('48a FAILED: points changed to %s on a played match', pts);
  raise notice 'ok   48a a match that has been PLAYED keeps its picks and points';
  raise notice '== 48. renumbering a finished fixture never rewrites the leaderboard';
end $$;

-- ---------------------------------------------------------------- 49. admin move
do $$
declare m bigint; res jsonb; n int; caught boolean;
begin
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (1,'mv_admin',4,'Everton','Fulham', now() + interval '9 days','scheduled');
  select id into m from matches where external_id='mv_admin';
  insert into predictions (match_id, player_id, home_score, away_score)
  values (m,'11111111-1111-1111-1111-111111111111',3,2);

  set local role authenticated;
  perform set_config('request.jwt.claim.sub','f0000000-0000-0000-0000-00000000000a', true);
  res := admin_move_match(m, 8);
  assert (res->>'picks_cleared')::int = 1,
    format('49a FAILED: admin move cleared %s picks, expected 1', res->>'picks_cleared');
  raise notice 'ok   49a admin move clears picks the same way the sync does';

  -- moving to the gameweek it is already in is a mistake worth catching
  caught := false;
  begin
    perform admin_move_match(m, 8);
  exception when others then caught := true; end;
  assert caught, '49b FAILED: moving a match to its own gameweek silently wiped picks again';
  raise notice 'ok   49b moving to the same gameweek -> refused, not a silent re-wipe';
  reset role;

  raise notice '== 49. the admin path and the sync path clear a match identically';
end $$;

-- ---------------------------------------------------------------- 50. prize split
do $$
declare r record; pot int;
begin
  -- League 1's split, which is what it was paid on. Read from the league since
  -- 0035; the old one-row prize_split table is gone.
  assert (select prize_split_is_valid(admin_pc, prize_pc) from leagues where sequence = 1),
    '50a FAILED: the split does not total 100';
  assert (select admin_pc from leagues where sequence = 1) = 10,
    '50a FAILED: admin cut is not 10%';
  assert (select prize_pc[3] from leagues where sequence = 1) = 15,
    '50a FAILED: third place is not 15%';
  raise notice 'ok   50a split is 50 / 25 / 15, admin 10, totalling 100';

  -- and the money actually follows it
  update leagues set entry_fee = 500 where id = 2;
  select 500 * count(*) into pot from league_entries where league_id = 2 and paid;
  for r in select rank, payout from league_payouts(2) where rank <= 3 order by rank loop
    raise notice '     rank % -> Rs %', r.rank, r.payout;
  end loop;
  assert (select payout from league_payouts(2) where rank = 3 limit 1)
         = floor(pot * 0.15),
    '50b FAILED: third place is not being paid 15% of the pot';
  raise notice 'ok   50b third place is paid 15%% of a Rs % pot', pot;
  raise notice '== 50. prize split: the extra 5%% reaches third place, not the rounding row';
end $$;

\echo ''
\echo '  SUITE 15 PASSED'
