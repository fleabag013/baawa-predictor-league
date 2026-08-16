-- Test suite 7: the exact write path the app uses — PostgREST-style upserts.
-- Regression cover for "permission denied for table predictions" on any edit.
\set ON_ERROR_STOP on
set client_min_messages = notice;

insert into auth.users (id, email, raw_user_meta_data) values
  ('a1111111-0000-0000-0000-000000000001','up1@bpl.internal','{"username":"upserter"}');
insert into league_entries (league_id, player_id, paid)
  select 1, id, true from players where username = 'upserter';
insert into matches (league_id, external_id, gameweek, home, away, kickoff, status) values
  (1,'up_a',1,'Arsenal','Coventry', now() + interval '5 days','scheduled'),
  (1,'up_b',1,'Chelsea','Everton',  now() + interval '5 days','scheduled');

-- ---------------------------------------------------------------- 20. predictions
do $$
declare m_a bigint; m_b bigint; uid uuid := 'a1111111-0000-0000-0000-000000000001'; h int; caught boolean;
begin
  select id into m_a from matches where external_id='up_a';
  select id into m_b from matches where external_id='up_b';

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', uid::text, true);

  -- 20a. first save — the INSERT path
  insert into predictions (match_id, player_id, home_score, away_score)
  values (m_a, uid, 3, 0);
  raise notice 'ok   20a first save (insert path)';

  -- 20b. editing it — the exact statement PostgREST emits, assigning every
  -- column in the payload. This is what was failing.
  insert into predictions (match_id, player_id, home_score, away_score)
  values (m_a, uid, 2, 1)
  on conflict (match_id, player_id) do update
    set match_id   = excluded.match_id,
        player_id  = excluded.player_id,
        home_score = excluded.home_score,
        away_score = excluded.away_score;
  select home_score into h from predictions where match_id=m_a and player_id=uid;
  assert h = 2, format('20b FAILED: score is %s, expected 2', h);
  raise notice 'ok   20b edit via full-payload upsert -> accepted, score updated';

  -- 20c. points is STILL not writable
  caught := false;
  begin
    update predictions set points = 9999 where match_id=m_a and player_id=uid;
  exception when insufficient_privilege then caught := true; end;
  assert caught, '20c FAILED: widening the grant let a player write their own points';
  raise notice 'ok   20c points still unwritable by a player';

  reset role;
  raise notice '== 20. predictions: upsert works, points still protected';
end $$;

-- ---------------------------------------------------------------- 21. chips
do $$
declare m_a bigint; m_b bigint; uid uuid := 'a1111111-0000-0000-0000-000000000001'; got bigint; caught boolean;
begin
  select id into m_a from matches where external_id='up_a';
  select id into m_b from matches where external_id='up_b';

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', uid::text, true);
  insert into predictions (match_id, player_id, home_score, away_score)
  values (m_b, uid, 1, 1) on conflict do nothing;

  -- 21a. place the joker
  insert into chips (league_id, player_id, gameweek, kind, match_id)
  values (1, uid, 1, 'joker', m_a);
  raise notice 'ok   21a joker placed';

  -- 21b. MOVE it — full-payload upsert, the thing that would have failed
  insert into chips (league_id, player_id, gameweek, kind, match_id)
  values (1, uid, 1, 'joker', m_b)
  on conflict (league_id, player_id, gameweek, kind) do update
    set league_id = excluded.league_id,
        player_id = excluded.player_id,
        gameweek  = excluded.gameweek,
        kind      = excluded.kind,
        match_id  = excluded.match_id;
  select match_id into got from chips where player_id=uid and kind='joker' and gameweek=1;
  assert got = m_b, '21b FAILED: joker did not move';
  raise notice 'ok   21b joker moved via full-payload upsert';

  -- 21c. the wildcard still cannot share the joker's match
  caught := false;
  begin
    insert into chips (league_id, player_id, gameweek, kind, match_id)
    values (1, uid, 1, 'wildcard', m_b);
  exception when unique_violation then caught := true; end;
  assert caught, '21c FAILED: wildcard landed on the joker''s match';
  raise notice 'ok   21c wildcard still blocked from the joker''s match';

  -- 21d. wildcard on a different match is fine
  insert into chips (league_id, player_id, gameweek, kind, match_id)
  values (1, uid, 1, 'wildcard', m_a);
  raise notice 'ok   21d wildcard on a different match -> accepted';

  reset role;
  raise notice '== 21. chips: place and MOVE both work, constraints intact';
end $$;

\echo ''
\echo '  SUITE 7 PASSED'
