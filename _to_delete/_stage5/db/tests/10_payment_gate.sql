-- Test suite 10: the payment gate, enforced in the database.
\set ON_ERROR_STOP on
set client_min_messages = notice;

insert into auth.users (id, email, raw_user_meta_data) values
  ('d1111111-0000-0000-0000-000000000001','skint@bpl.internal','{"username":"skint","full_name":"Sam Kint"}'),
  ('d1111111-0000-0000-0000-000000000002','flush@bpl.internal','{"username":"flush","full_name":"Fay Lush"}');
insert into league_entries (league_id, player_id, paid)
  select 1, id, false from players where username = 'skint';
insert into league_entries (league_id, player_id, paid)
  select 1, id, true  from players where username = 'flush';
insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (1,'gate_m',1,'Arsenal','Coventry', now() + interval '5 days','scheduled');

-- ---------------------------------------------------------------- 28. unpaid blocked
do $$
declare uid uuid := 'd1111111-0000-0000-0000-000000000001'; m bigint; caught boolean; n int;
begin
  select id into m from matches where external_id='gate_m';
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', uid::text, true);

  assert not has_paid_entry(), '28a FAILED: unpaid player reports as paid';
  raise notice 'ok   28a has_paid_entry() false for an unpaid player';

  caught := false;
  begin
    insert into predictions (match_id, player_id, home_score, away_score) values (m, uid, 2, 1);
  exception when others then caught := true; end;
  assert caught, '28b FAILED: an unpaid player saved a prediction';
  raise notice 'ok   28b unpaid player cannot save a prediction';

  caught := false;
  begin
    insert into chips (league_id, player_id, gameweek, kind, match_id) values (1, uid, 1, 'joker', m);
  exception when others then caught := true; end;
  assert caught, '28c FAILED: an unpaid player placed a chip';
  raise notice 'ok   28c unpaid player cannot place a chip';

  caught := false;
  begin
    insert into sideline_messages (kind, author_id, body) values ('chat', uid, 'let me in');
  exception when others then caught := true; end;
  assert caught, '28d FAILED: an unpaid player posted to the Sideline';
  raise notice 'ok   28d unpaid player cannot post to the Sideline';

  -- but they CAN still see the leaderboard, which is the point of the gate
  select count(*) into n from standings where league_id = 1;
  assert n > 0, '28e FAILED: unpaid player cannot read the leaderboard';
  raise notice 'ok   28e unpaid player CAN still read the leaderboard (% rows)', n;

  reset role;
  raise notice '== 28. unpaid: shut out of the competition, still sees the table';
end $$;

-- ---------------------------------------------------------------- 29. paid allowed
do $$
declare uid uuid := 'd1111111-0000-0000-0000-000000000002'; m bigint; n int;
begin
  select id into m from matches where external_id='gate_m';
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', uid::text, true);

  assert has_paid_entry(), '29a FAILED: paid player reports as unpaid';
  insert into predictions (match_id, player_id, home_score, away_score) values (m, uid, 2, 1);
  insert into chips (league_id, player_id, gameweek, kind, match_id) values (1, uid, 1, 'joker', m);
  insert into sideline_messages (kind, author_id, body) values ('chat', uid, 'in like flynn');
  raise notice 'ok   29a paid player can predict, chip and post';

  reset role;
  raise notice '== 29. paid: full access';
end $$;

-- ---------------------------------------------------------------- 30. names on the table
do $$
declare fn text;
begin
  select full_name into fn from standings where league_id = 1 and username = 'flush';
  assert fn = 'Fay Lush', format('30a FAILED: full_name is %s', fn);
  raise notice 'ok   30a standings carries full_name for the leaderboard subline';

  -- player_history survived the CASCADE rebuild
  perform 1 from player_history limit 1;
  raise notice 'ok   30b player_history still exists after the view rebuild';
end $$;

\echo ''
\echo '  SUITE 10 PASSED'
