-- Test suite 2: the 60-minute lock window and the agreed tiebreak.
-- Runs on a database that has had 0001 + 0002 applied and 01_* already seeded.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- Three matches straddling the lock boundary, all in a future gameweek.
insert into matches (league_id, external_id, gameweek, home, away, kickoff, status) values
  (1,'lock_open',  4,'Wolves','Burnley',  now() + interval '3 hours',  'scheduled'), -- locks in 2h
  (1,'lock_soon',  4,'Luton','Norwich',   now() + interval '90 minutes','scheduled'), -- locks in 30m
  (1,'lock_shut',  4,'Watford','Stoke',   now() + interval '30 minutes','scheduled'); -- locked 30m ago

-- ---------------------------------------------------------------- 6. lock window
do $$
declare m_open bigint; m_shut bigint; caught boolean; n int;
begin
  select id into m_open from matches where external_id='lock_open';
  select id into m_shut from matches where external_id='lock_shut';

  set local role authenticated;
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111', true);

  -- 6a. a match kicking off in 3 hours is still open
  insert into predictions (match_id, player_id, home_score, away_score)
  values (m_open, auth.uid(), 1, 1);
  raise notice 'ok   6a pick on a match locking in 2h -> accepted';

  -- 6b. a match kicking off in 30 minutes locked half an hour ago
  caught := false;
  begin
    insert into predictions (match_id, player_id, home_score, away_score)
    values (m_shut, auth.uid(), 1, 1);
  exception when insufficient_privilege or check_violation then caught := true; end;
  assert caught, '6b FAILED: pick accepted inside the 60-minute lock window';
  raise notice 'ok   6b pick 30m before kickoff -> rejected (locked 30m ago)';

  -- 6c. an already-placed pick cannot be edited once inside the window
  reset role;
  insert into predictions (match_id, player_id, home_score, away_score)
  values (m_shut, '11111111-1111-1111-1111-111111111111', 0, 0);
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111', true);

  update predictions set home_score = 5 where match_id = m_shut and player_id = auth.uid();
  get diagnostics n = row_count;
  assert n = 0, '6c FAILED: edited a pick inside the lock window';
  raise notice 'ok   6c editing inside the lock window -> blocked';

  -- 6d. chips honour the same clock
  caught := false;
  begin
    insert into chips (league_id, player_id, gameweek, kind, match_id)
    values (1, auth.uid(), 4, 'joker', m_shut);
  exception when insufficient_privilege or check_violation then caught := true; end;
  assert caught, '6d FAILED: chip placed inside the lock window';
  raise notice 'ok   6d chip inside the lock window -> rejected';

  reset role;
  raise notice '== 6. lock window: everything about a match freezes 60 minutes before kickoff';
end $$;

-- ---------------------------------------------------------------- 7. reveal at lock
do $$
declare m_open bigint; m_shut bigint; visible int;
begin
  select id into m_open from matches where external_id='lock_open';
  select id into m_shut from matches where external_id='lock_shut';

  -- rival predicts both
  insert into predictions (match_id, player_id, home_score, away_score)
  values (m_open,'22222222-2222-2222-2222-222222222222',3,3),
         (m_shut,'22222222-2222-2222-2222-222222222222',4,4);

  set local role authenticated;
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111', true);

  select count(*) into visible from predictions where match_id = m_open;
  assert visible = 1, format('7a FAILED: saw %s picks on an unlocked match', visible);
  raise notice 'ok   7a rival pick before lock -> hidden';

  select count(*) into visible from predictions where match_id = m_shut;
  assert visible = 2, format('7b FAILED: saw %s picks on a locked match, expected 2', visible);
  raise notice 'ok   7b rival pick after lock, before kickoff -> visible';

  reset role;
  raise notice '== 7. reveal at lock: an hour of visible picks before kick, none of them changeable';
end $$;

-- ---------------------------------------------------------------- 8. tiebreak
-- Four players deliberately level on points, separated one criterion at a time.
do $$
declare gw int := 5; i int; m1 bigint; m2 bigint; m3 bigint; m4 bigint;
        r record; expected text[];
begin
  -- a fresh finished gameweek
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, home_score, away_score, status) values
    (1,'tb1',gw,'A','B', now() - interval '2 days', 2,1,'finished'),
    (1,'tb2',gw,'C','D', now() - interval '2 days', 2,1,'finished'),
    (1,'tb3',gw,'E','F', now() - interval '2 days', 2,1,'finished'),
    (1,'tb4',gw,'G','H', now() - interval '2 days', 2,1,'finished');
  select id into m1 from matches where external_id='tb1';
  select id into m2 from matches where external_id='tb2';
  select id into m3 from matches where external_id='tb3';
  select id into m4 from matches where external_id='tb4';

  insert into auth.users (id, email, raw_user_meta_data) values
    ('aaaaaaaa-0000-0000-0000-000000000001','a@x','{"username":"alpha"}'),
    ('bbbbbbbb-0000-0000-0000-000000000002','b@x','{"username":"bravo"}'),
    ('cccccccc-0000-0000-0000-000000000003','c@x','{"username":"charlie"}');
  insert into league_entries (league_id, player_id, paid)
    select 2, id, true from players where username in ('alpha','bravo','charlie');
  -- put them in league 2 to keep league 1's earlier assertions intact
  update matches set league_id = 2 where external_id in ('tb1','tb2','tb3','tb4');

  -- alpha:   3 + 3 + 3 + 3            = 12, 0 exact, 4 correct, 0 joker pts
  -- bravo:   5 + 3 + 3 + (wrong 0)    = 11 -> add nothing; make it 12 via exact+outcome
  --          5 + 5 + 0 + ... we want equal points, different exact counts.
  -- Design: everyone lands on 12.
  --   alpha   3,3,3,3      -> 12 pts, 0 exact, 4 correct, joker 0
  --   bravo   5,5,2,0      -> 12 pts, 2 exact, 2 correct, joker 0   (2 = wildcard save)
  --   charlie 6,3,3,0      -> 12 pts, 0 exact, 3 correct, joker 6
  insert into predictions (match_id, player_id, home_score, away_score) values
    (m1,'aaaaaaaa-0000-0000-0000-000000000001',3,0),
    (m2,'aaaaaaaa-0000-0000-0000-000000000001',4,0),
    (m3,'aaaaaaaa-0000-0000-0000-000000000001',5,0),
    (m4,'aaaaaaaa-0000-0000-0000-000000000001',6,0),

    (m1,'bbbbbbbb-0000-0000-0000-000000000002',2,1),   -- exact 5
    (m2,'bbbbbbbb-0000-0000-0000-000000000002',2,1),   -- exact 5
    (m3,'bbbbbbbb-0000-0000-0000-000000000002',0,3),   -- wrong + wildcard = 2
    (m4,'bbbbbbbb-0000-0000-0000-000000000002',0,4),   -- wrong = 0

    (m1,'cccccccc-0000-0000-0000-000000000003',3,0),   -- outcome + joker = 6
    (m2,'cccccccc-0000-0000-0000-000000000003',4,0),   -- outcome = 3
    (m3,'cccccccc-0000-0000-0000-000000000003',5,0),   -- outcome = 3
    (m4,'cccccccc-0000-0000-0000-000000000003',0,9);   -- wrong = 0

  insert into chips (league_id, player_id, gameweek, kind, match_id) values
    (2,'bbbbbbbb-0000-0000-0000-000000000002',gw,'wildcard',m3),
    (2,'cccccccc-0000-0000-0000-000000000003',gw,'joker',   m1);

  perform recalculate_scores(2);

  for r in select username, points, exact_scores, correct_outcomes, joker_points, rank
             from standings where league_id = 2 order by ordering loop
    raise notice '     % : % pts | % exact | % correct | % joker pts | rank %',
      rpad(r.username,8), r.points, r.exact_scores, r.correct_outcomes, r.joker_points, r.rank;
  end loop;

  -- all level on points
  assert (select count(distinct points) from standings where league_id=2 and picks_made>0) = 1,
    '8 FAILED: players were not level on points, tiebreak untested';

  -- bravo wins on exact scores (2 vs 0)
  assert (select rank from standings where league_id=2 and username='bravo') = 1,
    '8a FAILED: most exact scores did not win the tiebreak';
  raise notice 'ok   8a level on points -> most exact scores wins';

  -- alpha beats charlie on correct outcomes (4 vs 3), despite charlie having joker points
  assert (select rank from standings where league_id=2 and username='alpha') = 2,
    '8b FAILED: correct outcomes did not break the tie ahead of joker points';
  raise notice 'ok   8b level on exact scores -> most correct outcomes wins';

  assert (select rank from standings where league_id=2 and username='charlie') = 3,
    '8c FAILED: unexpected rank for charlie';
  raise notice 'ok   8c joker points sit last in the order, as agreed';

  -- a wildcard save must NOT count as a correct outcome
  assert (select correct_outcomes from standings where league_id=2 and username='bravo') = 2,
    '8d FAILED: a wildcard-saved (wrong) pick was counted as a correct outcome';
  raise notice 'ok   8d wildcard save (2 pts, wrong pick) -> not counted as correct';

  raise notice '== 8. tiebreak: points -> exact -> correct outcomes -> joker points';
end $$;

\echo ''
\echo '  SUITE 2 PASSED'
