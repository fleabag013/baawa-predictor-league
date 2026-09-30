-- Test suite 31: each league carries its own prize split (0035).
--
-- League 2 pays five places. League 1 paid three, and was paid out on 20 Sep.
-- The split used to be one row for the whole competition, recomputed on every
-- call, so paying five in league 2 would have rewritten league 1's payouts.
-- Section 104 is the test that exists for that.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- A throwaway league with six paid players at ₹500, so the pot is ₹3,000.
-- `correct` is how many of five 2-1 matches each player calls; a correct call
-- is 3 points and nothing is exact, so ties are true ties through the tiebreak.
create or replace function pg_temp.seed_league(p_split integer[], p_correct integer[])
returns bigint
language plpgsql
as $$
declare lg bigint; i int;
begin
  insert into leagues (slug, name, sequence, first_gw, last_gw, entry_fee, status, admin_pc, prize_pc)
  values ('prize-test', 'Prize Test', 98, 6, 6, 500, 'active', 10, p_split)
  returning id into lg;

  for i in 1 .. cardinality(p_correct) loop
    insert into auth.users (id, email, raw_user_meta_data)
    values (gen_random_uuid(), 'topfive' || i || '@x',
            jsonb_build_object('username', 'topfive_' || i));
  end loop;

  insert into league_entries (league_id, player_id, paid)
  select lg, id, true from players where username like 'topfive\_%';

  insert into matches (league_id, external_id, gameweek, home, away, kickoff, home_score, away_score, status)
  select lg, 'prize_' || g, 6, 'H' || g, 'A' || g, now() - interval '2 days', 2, 1, 'finished'
    from generate_series(1, 5) g;

  insert into predictions (match_id, player_id, home_score, away_score)
  select m.id, pl.id,
         case when g <= p_correct[n] then 3 else 0 end,
         case when g <= p_correct[n] then 0 else 4 end
    from generate_series(1, cardinality(p_correct)) n
    join players pl on pl.username = 'topfive_' || n
    join generate_series(1, 5) g on true
    join matches m on m.league_id = lg and m.external_id = 'prize_' || g;

  perform recalculate_scores(lg);
  return lg;
end;
$$;

create or replace function pg_temp.paid(p_league bigint, p_username text)
returns integer language sql as $$
  select payout from league_payouts(p_league) where username = p_username;
$$;

-- ------------------------------------------------ 104. the split is per league
do $$
begin
  assert (select prize_pc from leagues where sequence = 2) = array[40,20,15,10,5],
    '104a FAILED: league 2 does not pay 40/20/15/10/5';
  assert (select admin_pc from leagues where sequence = 2) = 10,
    '104a FAILED: league 2 admin cut is not 10';
  raise notice 'ok   104a league 2 pays five places, admin 10';

  -- The bug this migration exists to prevent: league 1 was paid on 50/25/15.
  assert (select prize_pc from leagues where sequence = 1) = array[50,25,15],
    '104b FAILED: league 1''s split changed after it was paid out';
  raise notice 'ok   104b league 1 keeps the split it was paid on';

  assert not exists (select 1 from leagues where not prize_split_is_valid(admin_pc, prize_pc)),
    '104c FAILED: a league''s split does not total 100';
  raise notice 'ok   104c every league''s split totals 100';
  raise notice '== 104. the prize split belongs to the league';
end $$;

-- ------------------------------------------------ 105. five places paid
begin;
do $$
declare lg bigint; total int;
begin
  lg := pg_temp.seed_league(array[40,20,15,10,5], array[5,4,3,2,1,0]);
  assert pg_temp.paid(lg, 'topfive_1') = 1200, '105a FAILED: 1st is not 40% of 3000';
  assert pg_temp.paid(lg, 'topfive_2') = 600,  '105a FAILED: 2nd is not 20%';
  assert pg_temp.paid(lg, 'topfive_3') = 450,  '105a FAILED: 3rd is not 15%';
  assert pg_temp.paid(lg, 'topfive_4') = 300,  '105a FAILED: 4th is not 10%';
  assert pg_temp.paid(lg, 'topfive_5') = 150,  '105a FAILED: 5th is not 5%';
  assert pg_temp.paid(lg, 'topfive_6') = 0,    '105a FAILED: 6th was paid';
  raise notice 'ok   105a 1200 / 600 / 450 / 300 / 150, sixth gets nothing';

  assert pg_temp.paid(lg, '(admin + rounding)') = 300, '105b FAILED: admin row is not 10%';
  select sum(payout) into total from league_payouts(lg);
  assert total = 3000, format('105b FAILED: payouts sum to %s, pot is 3000', total);
  raise notice 'ok   105b admin 300, and it all reconciles to the pot';
  raise notice '== 105. a five-place league pays five places';
end $$;
rollback;

-- ------------------------------------------------ 106. ties at the bottom of the prizes
begin;
do $$
declare lg bigint;
begin
  -- Two tie for 5th: they split 5th's 5%, and nobody below is paid.
  lg := pg_temp.seed_league(array[40,20,15,10,5], array[5,4,3,2,1,1]);
  assert pg_temp.paid(lg, 'topfive_5') = 75, '106a FAILED: tied 5th did not get half of 5%';
  assert pg_temp.paid(lg, 'topfive_6') = 75, '106a FAILED: other tied 5th did not get half of 5%';
  assert pg_temp.paid(lg, 'topfive_4') = 300, '106a FAILED: 4th was disturbed by a tie below';
  raise notice 'ok   106a two tied for 5th take 75 each';
end $$;
rollback;

begin;
do $$
declare lg bigint;
begin
  -- Three tie for 4th: they pool 4th and 5th (15%) and there is no 6th prize
  -- for the third of them to reach into.
  lg := pg_temp.seed_league(array[40,20,15,10,5], array[5,4,3,2,2,2]);
  assert pg_temp.paid(lg, 'topfive_4') = 150, '106b FAILED: three tied for 4th did not pool 4th+5th';
  assert pg_temp.paid(lg, 'topfive_6') = 150, '106b FAILED: the third of them was not paid equally';
  assert pg_temp.paid(lg, '(admin + rounding)') = 300, '106b FAILED: a prize past 5th was invented';
  raise notice 'ok   106b three tied for 4th pool 4th and 5th, 150 each';
  raise notice '== 106. ties pool whatever places they occupy, however deep the prizes go';
end $$;
rollback;

-- ------------------------------------------------ 107. bad splits are refused
begin;
do $$
declare rejected int := 0; attempt integer[]; lg bigint;
begin
  insert into leagues (slug, name, sequence, first_gw, last_gw, admin_pc, prize_pc)
  values ('split-test', 'Split Test', 97, 1, 1, 10, array[50,25,15])
  returning id into lg;

  foreach attempt slice 1 in array array[
    array[40,20,15,10,4],   -- totals 99
    array[40,20,15,10,6],   -- totals 101
    array[40,20,10,15,5],   -- 4th paid more than 3rd
    array[40,20,15,15,0]    -- a zero place
  ] loop
    begin
      update leagues set prize_pc = attempt where id = lg;
    exception when check_violation then
      rejected := rejected + 1;
    end;
  end loop;
  assert rejected = 4, format('107a FAILED: only %s of 4 bad splits were refused', rejected);
  raise notice 'ok   107a wrong total, upside-down order and zero places are refused';

  begin
    update leagues set prize_pc = null where id = lg;
    assert false, '107b FAILED: a NULL split was accepted';
  exception when not_null_violation or check_violation then null;
  end;
  begin
    update leagues set prize_pc = '{}' where id = lg;
    assert false, '107b FAILED: an empty split was accepted';
  exception when check_violation then null;
  end;
  raise notice 'ok   107b NULL and empty splits are refused, not waved through';

  -- Before any match locks, the split can change. That is how league 2 got five places.
  update leagues set admin_pc = 10, prize_pc = array[40,20,15,10,5] where id = lg;
  raise notice 'ok   107c the split can change before the league starts';

  -- Once a match has locked, it cannot.
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (lg, 'split_1', 1, 'H', 'A', now() + interval '30 minutes', 'scheduled');
  begin
    update leagues set prize_pc = array[50,25,15] where id = lg;
    assert false, '107d FAILED: the split changed after the first match locked';
  exception when check_violation then null;
  end;
  raise notice 'ok   107d frozen once the first match locks (30 min to kickoff is inside the 60-min lock)';

  -- Other columns on the row are still editable. The freeze is on the money only.
  update leagues set name = 'Split Test Renamed' where id = lg;
  raise notice 'ok   107e the rest of the league row is not frozen';
  raise notice '== 107. a split is whole, ordered, and fixed once people have played on it';
end $$;
rollback;

-- ------------------------------------------------ 108. guests see the split
begin;
do $$
declare pcs integer[];
begin
  set local role anon;
  select prize_pc into pcs from public_leagues where sequence = 2;
  reset role;
  assert pcs = array[40,20,15,10,5], '108a FAILED: a guest cannot see league 2''s prizes';
  raise notice 'ok   108a a guest can read the split, as on the rules page';
end $$;
rollback;

\echo ''
\echo '  SUITE 31 PASSED'
