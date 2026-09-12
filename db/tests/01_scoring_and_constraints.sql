-- Test suite: scoring matrix, structural constraints, RLS and column grants.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- ---------------------------------------------------------------- seed
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111','flea@bpl.internal',    '{"username":"flea"}'),
  ('22222222-2222-2222-2222-222222222222','rival@bpl.internal',   '{"username":"rival"}'),
  ('33333333-3333-3333-3333-333333333333','lurker@bpl.internal',  '{"username":"lurker"}');

-- paid = true: since migration 0011 an unpaid entry cannot write predictions.
insert into league_entries (league_id, player_id, paid)
select 1, id, true from players;

-- GW1 kicked off in the past and is finished; GW2 likewise; GW3 is in the future.
insert into matches (league_id, external_id, gameweek, home, away, kickoff, home_score, away_score, status) values
  (1,'m1',1,'Arsenal','Coventry',      now() - interval '3 days', 2,1,'finished'),
  (1,'m2',1,'Chelsea','Sunderland',    now() - interval '3 days', 2,1,'finished'),
  (1,'m3',1,'Liverpool','Palace',      now() - interval '3 days', 2,1,'finished'),
  (1,'m4',1,'Everton','Hull',          now() - interval '3 days', 2,1,'finished'),
  (1,'m5',1,'Brentford','Spurs',       now() - interval '3 days', 2,1,'finished'),
  (1,'m6',2,'Villa','Brighton',        now() - interval '1 day',  2,1,'finished'),
  (1,'m7',2,'City','Forest',           now() - interval '1 day',  2,1,'finished'),
  (1,'m8',2,'Leeds','Fulham',          now() - interval '1 day',  1,1,'finished'),
  (1,'m9',3,'Newcastle','Ipswich',     now() + interval '5 days', null,null,'scheduled');

-- flea's picks. Actual results are 2-1 everywhere except m8 (1-1).
insert into predictions (match_id, player_id, home_score, away_score)
select m.id,'11111111-1111-1111-1111-111111111111'::uuid, v.h, v.a
from (values
  ('m1',2,1),  -- exact,   no chip            -> 5
  ('m2',1,0),  -- outcome, no chip            -> 3
  ('m3',0,1),  -- wrong,   no chip            -> 0
  ('m4',3,0),  -- outcome, JOKER              -> 6
  ('m5',0,2),  -- wrong,   WILDCARD           -> 2
  ('m6',2,1),  -- exact,   JOKER              -> 10
  ('m7',2,1),  -- exact,   WILDCARD (wasted)  -> 5
  ('m8',0,0)   -- draw predicted, draw actual -> 3
) as v(ext,h,a) join matches m on m.external_id = v.ext;

insert into chips (league_id, player_id, gameweek, kind, match_id)
select 1,'11111111-1111-1111-1111-111111111111'::uuid, m.gameweek, v.kind, m.id
from (values ('m4','joker'),('m5','wildcard'),('m6','joker'),('m7','wildcard')) as v(ext,kind)
join matches m on m.external_id = v.ext;

-- rival: two exact scores, no chips. Used for the standings tiebreak test.
insert into predictions (match_id, player_id, home_score, away_score)
select m.id,'22222222-2222-2222-2222-222222222222'::uuid, 2,1
from matches m where m.external_id in ('m1','m2','m3');

select recalculate_scores(1);

-- ---------------------------------------------------------------- 1. scoring matrix
do $$
declare r record; expected int; bad int := 0;
begin
  for r in
    select m.external_id, p.points,
           case m.external_id
             when 'm1' then 5  when 'm2' then 3  when 'm3' then 0  when 'm4' then 6
             when 'm5' then 2  when 'm6' then 10 when 'm7' then 5  when 'm8' then 3
           end as want
    from predictions p join matches m on m.id = p.match_id
    where p.player_id = '11111111-1111-1111-1111-111111111111'
    order by m.external_id
  loop
    if r.points is distinct from r.want then
      raise warning 'FAIL %: got % expected %', r.external_id, r.points, r.want;
      bad := bad + 1;
    else
      raise notice 'ok   % -> % pts', r.external_id, r.points;
    end if;
  end loop;
  assert bad = 0, format('%s scoring mismatches', bad);
  raise notice '== 1. scoring matrix: all 6 point values correct (0,2,3,5,6,10)';
end $$;

-- ---------------------------------------------------------------- 2. idempotency
do $$
declare before_sum int; after_sum int; changed int;
begin
  select sum(points) into before_sum from predictions;
  select recalculate_scores(1) into changed;
  select sum(points) into after_sum from predictions;
  assert changed = 0, format('second run reported %s changed rows, expected 0', changed);
  assert before_sum = after_sum, 'totals drifted on re-run';
  raise notice '== 2. idempotent: re-run changed 0 rows, total still %', after_sum;
end $$;

-- ---------------------------------------------------------------- 3. structural constraints
do $$
declare m_a bigint; m_b bigint; m_gw3 bigint; caught boolean;
begin
  select id into m_a   from matches where external_id = 'm1';
  select id into m_b   from matches where external_id = 'm2';
  select id into m_gw3 from matches where external_id = 'm9';

  -- 3a. a second joker in the same gameweek
  caught := false;
  begin
    insert into chips (league_id, player_id, gameweek, kind, match_id)
    values (1,'11111111-1111-1111-1111-111111111111',1,'joker',m_a);
  exception when unique_violation then caught := true; end;
  assert caught, '3a FAILED: a second joker in one gameweek was allowed';
  raise notice 'ok   3a two jokers in one gameweek -> rejected';

  -- 3b. joker and wildcard on the SAME match
  caught := false;
  begin
    insert into chips (league_id, player_id, gameweek, kind, match_id)
    values (1,'22222222-2222-2222-2222-222222222222',1,'joker',m_a);
    insert into chips (league_id, player_id, gameweek, kind, match_id)
    values (1,'22222222-2222-2222-2222-222222222222',1,'wildcard',m_a);
  exception when unique_violation then caught := true; end;
  assert caught, '3b FAILED: joker and wildcard shared a match';
  raise notice 'ok   3b joker + wildcard on same match -> rejected';

  -- 3c. chip claiming gameweek 1 but pointing at a gameweek 3 match
  caught := false;
  begin
    -- A prediction first, so it is the composite FK that refuses this and not
    -- 0032's chip_requires_prediction trigger. Triggers fire before
    -- constraints, so without this the test would pass on the wrong error.
    insert into predictions (match_id, player_id, home_score, away_score)
    values (m_gw3,'33333333-3333-3333-3333-333333333333',0,0)
    on conflict (match_id, player_id) do nothing;
    insert into chips (league_id, player_id, gameweek, kind, match_id)
    values (1,'33333333-3333-3333-3333-333333333333',1,'joker',m_gw3);
  exception when foreign_key_violation then caught := true; end;
  assert caught, '3c FAILED: chip pointed at a match outside its gameweek';
  raise notice 'ok   3c chip on a match from another gameweek -> rejected';

  -- 3d. duplicate prediction
  caught := false;
  begin
    insert into predictions (match_id, player_id, home_score, away_score)
    values (m_a,'11111111-1111-1111-1111-111111111111',9,9);
  exception when unique_violation then caught := true; end;
  assert caught, '3d FAILED: duplicate prediction allowed';
  raise notice 'ok   3d duplicate prediction -> rejected';

  raise notice '== 3. structural constraints: all bad states rejected by the database';
end $$;

-- ---------------------------------------------------------------- 4. standings
do $$
declare flea_pts int; rival_pts int; flea_rank int; lurker_rank int;
begin
  select points into flea_pts  from standings where league_id=1 and username='flea';
  select points into rival_pts from standings where league_id=1 and username='rival';
  select rank   into flea_rank from standings where league_id=1 and username='flea';
  select rank   into lurker_rank from standings where league_id=1 and username='lurker';
  assert flea_pts = 34, format('flea should have 34, got %s', flea_pts);
  assert rival_pts = 15, format('rival should have 15 (three exact scores), got %s', rival_pts);
  assert flea_rank = 1, 'flea should be 1st';
  assert lurker_rank = 3, 'lurker (no picks) should be last, not missing';
  raise notice '== 4. standings: flea % / rival % / lurker ranked % with zero picks',
    flea_pts, rival_pts, lurker_rank;
end $$;

-- ---------------------------------------------------------------- 5. RLS + column grants
-- Everything below runs as `authenticated` with a faked JWT subject.
do $$
declare caught boolean; visible int; m_future bigint; m_past bigint;
begin
  select id into m_future from matches where external_id = 'm9';
  select id into m_past   from matches where external_id = 'm1';

  set local role authenticated;
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111', true);

  -- 5a. a player cannot write their own points
  caught := false;
  begin
    update predictions set points = 9999 where player_id = auth.uid();
  exception when insufficient_privilege then caught := true; end;
  assert caught, '5a FAILED: player was able to set their own points';
  raise notice 'ok   5a player writing points -> denied by column grant';

  -- 5b. predictions on a match that has already kicked off
  caught := false;
  begin
    update predictions set home_score = 7 where match_id = m_past and player_id = auth.uid();
    if not found then caught := true; end if;
  exception when others then caught := true; end;
  assert caught, '5b FAILED: prediction editable after kickoff';
  raise notice 'ok   5b editing a pick after kickoff -> blocked';

  -- 5c. cannot see a rival's pick on a match that has not kicked off
  insert into predictions (match_id, player_id, home_score, away_score)
  values (m_future, auth.uid(), 1, 0);
  reset role;
  insert into predictions (match_id, player_id, home_score, away_score)
  values (m_future, '22222222-2222-2222-2222-222222222222', 4, 4);
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111', true);

  select count(*) into visible from predictions where match_id = m_future;
  assert visible = 1, format('5c FAILED: saw %s picks on an unplayed match, expected only my own', visible);
  raise notice 'ok   5c rival pick on an unplayed match -> hidden';

  -- 5d. ...but visible once it has kicked off
  select count(*) into visible from predictions where match_id = m_past;
  assert visible = 2, format('5d FAILED: saw %s picks on a played match, expected 2', visible);
  raise notice 'ok   5d picks on a played match -> visible to everyone';

  reset role;
  -- (the exact lock boundary is migration 0002's business; suite 2 tests it)
  raise notice '== 5. RLS: points protected, locked picks immutable, no early peeking';
end $$;

\echo ''
\echo '  ALL TESTS PASSED'
