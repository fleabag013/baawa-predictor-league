-- Test suite 29: paying for one league does not pay for the next.
--
-- The bug: has_paid_entry() had no league filter, so everyone who paid into
-- Early Doors read as paid for Finding Feet. The write policies were fine —
-- they join on the match's league — so the effect was an app that said you
-- were in and a save that refused you.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- ------------------------------------------------- 99. current_league_id()
begin;
do $$
declare got bigint; want bigint;
begin
  -- Active wins over everything.
  update leagues set status = 'complete';
  update leagues set status = 'active' where sequence = 2;
  select id into want from leagues where sequence = 2;
  select current_league_id() into got;
  assert got = want, format('99a FAILED: picked %s, wanted the active league %s', got, want);
  raise notice 'ok   99a the active league is the current one';

  -- No active: the next one due, earliest first.
  update leagues set status = 'complete';
  update leagues set status = 'upcoming' where sequence in (3, 4);
  select id into want from leagues where sequence = 3;
  select current_league_id() into got;
  assert got = want, format('99b FAILED: picked %s, wanted the earliest upcoming %s', got, want);
  raise notice 'ok   99b with none active, the next one due';

  -- Everything finished: the most recent.
  update leagues set status = 'complete';
  select id into want from leagues order by sequence desc limit 1;
  select current_league_id() into got;
  assert got = want, format('99c FAILED: picked %s, wanted the latest %s', got, want);
  raise notice 'ok   99c with all of them finished, the most recent';

  raise notice '== 99. one rule for which league is current';
end $$;
rollback;

-- ------------------------------------------- 100. last season's fee buys nothing
begin;
do $$
declare old_lg bigint; new_lg bigint; pid uuid; answer boolean;
begin
  select id into old_lg from leagues order by sequence limit 1;
  select id into new_lg from leagues where sequence = 2;
  select id into pid from players where pending_delete_at is null limit 1;

  -- Exactly the live shape: one league finished and paid for, the next one
  -- open, joined but not paid.
  -- Quiet every other league first. The fixtures leave a later league
  -- 'active', and active outranks 'open' — so without this, the league under
  -- test is not the current one and the assertion measures the wrong thing.
  update leagues set status = 'complete';
  update leagues set status = 'open' where id = new_lg;

  delete from league_entries where player_id = pid;
  insert into league_entries (league_id, player_id, paid) values (old_lg, pid, true);
  insert into league_entries (league_id, player_id, paid) values (new_lg, pid, false);

  -- has_paid_entry() reads auth.uid(), which the stub derives from
  -- request.jwt.claim.sub — the singular, dotted GUC. Setting the JSON
  -- 'claims' blob instead leaves auth.uid() null, and a null uid makes this
  -- function return false for everyone, which would have made 100a pass
  -- without testing anything.
  perform set_config('request.jwt.claim.sub', pid::text, true);
  set local role authenticated;

  select has_paid_entry() into answer;
  reset role;
  assert answer is false,
    '100a FAILED: a paid entry in a FINISHED league counted as paid for the current one';
  raise notice 'ok   100a paying for last season does not pay for this one';

  -- Pay for the current one and it flips.
  update league_entries set paid = true where league_id = new_lg and player_id = pid;
  perform set_config('request.jwt.claim.sub', pid::text, true);
  set local role authenticated;
  select has_paid_entry() into answer;
  reset role;
  assert answer is true, '100b FAILED: paying the current league did not register';
  raise notice 'ok   100b and paying this one does';

  raise notice '== 100. a new season is a new entry fee';
end $$;
rollback;

-- ------------------------------------------- 101. the write gate already agreed
begin;
do $$
declare old_lg bigint; new_lg bigint; mid bigint; pid uuid; blocked boolean := false;
begin
  select id into old_lg from leagues order by sequence limit 1;
  select id into new_lg from leagues where sequence = 2;
  select id into pid from players where pending_delete_at is null limit 1;

  -- Quiet every other league first. The fixtures leave a later league
  -- 'active', and active outranks 'open' — so without this, the league under
  -- test is not the current one and the assertion measures the wrong thing.
  update leagues set status = 'complete';
  update leagues set status = 'open' where id = new_lg;
  delete from league_entries where player_id = pid;
  insert into league_entries (league_id, player_id, paid) values (old_lg, pid, true);
  insert into league_entries (league_id, player_id, paid) values (new_lg, pid, false);

  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (new_lg, 'ppl_a', (select first_gw from leagues where id = new_lg),
          'Arsenal', 'Chelsea', now() + interval '3 days', 'scheduled')
  returning id into mid;

  perform set_config('request.jwt.claim.sub', pid::text, true);
  set local role authenticated;
  begin
    insert into predictions (match_id, player_id, home_score, away_score)
    values (mid, pid, 1, 0);
  exception when insufficient_privilege then blocked := true;
  end;
  reset role;

  -- This is why the bug was confusing rather than costly: the database was
  -- always right, only the screen was wrong.
  assert blocked, '101a FAILED: an unpaid entry saved a prediction in the new league';
  raise notice 'ok   101a the database refused the pick all along — only the UI was fooled';

  raise notice '== 101. the gate held; the sign on the door was wrong';
end $$;
rollback;

\echo ''
\echo '  SUITE 29 PASSED'
