-- Test suite 22: the pot on the leaderboard is the pot that gets paid out.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- ---------------------------------------------------------------- 74. one number
begin;
do $$
declare r record; payout_total integer; fee integer;
begin
  select * into r from league_pot(1);
  assert r.pot = r.entry_fee * r.paid,
    format('74a FAILED: pot %s is not fee %s x paid %s', r.pot, r.entry_fee, r.paid);
  raise notice 'ok   74a the pot is the fee times the PAID count';

  -- 74b. THE assertion. Everything else here is arithmetic; this is the one
  -- that says the headline figure and the money agree. league_payouts() hands
  -- out every rupee it believes exists, including the admin-and-rounding row,
  -- so its total must be exactly what the leaderboard advertises.
  select coalesce(sum(payout), 0) into payout_total from league_payouts(1);
  assert payout_total = r.pot,
    format('74b FAILED: the leaderboard shows %s, league_payouts distributes %s',
           r.pot, payout_total);
  raise notice 'ok   74b it matches what league_payouts actually distributes';

  -- 74c. the old bug, stated directly. standings lists everyone who joined, so
  -- entry_fee x standings.length was the wrong sum whenever anyone was unpaid.
  if r.entered > r.paid then
    assert r.pot < r.entry_fee * r.entered,
      '74c FAILED: the pot still counts unpaid entries';
    raise notice 'ok   74c unpaid entries are excluded (% entered, % paid)', r.entered, r.paid;
  else
    raise notice 'ok   74c (everyone is paid in this fixture, see 75 for the moving part)';
  end if;

  raise notice '== 74. displayed pot = distributed pot';
end $$;
rollback;

-- ---------------------------------------------------------------- 75. it moves
begin;
do $$
declare before_ record; after_ record; payout_total integer;
begin
  select * into before_ from league_pot(1);

  -- Someone joins and has not paid: the group grows, the pot does not.
  insert into auth.users (id, email, raw_user_meta_data)
  values ('a0250000-0000-4000-8000-000000000001','potskint@bpl.internal','{"username":"potskint"}');
  insert into league_entries (league_id, player_id, paid) values (1,'a0250000-0000-4000-8000-000000000001', false);

  select * into after_ from league_pot(1);
  assert after_.entered = before_.entered + 1,
    format('75a FAILED: entered went %s -> %s', before_.entered, after_.entered);
  assert after_.pot = before_.pot,
    format('75a FAILED: an unpaid entry added %s to the pot', after_.pot - before_.pot);
  raise notice 'ok   75a joining without paying grows the group, not the pot';

  -- And still agrees with the payout function while it is in that state.
  select coalesce(sum(payout), 0) into payout_total from league_payouts(1);
  assert payout_total = after_.pot,
    format('75a FAILED: with an unpaid entry, display %s vs payout %s', after_.pot, payout_total);
  raise notice 'ok   75a and the two still agree with an unpaid player present';

  -- Now they pay.
  update league_entries set paid = true
   where league_id = 1 and player_id = 'a0250000-0000-4000-8000-000000000001';
  select * into after_ from league_pot(1);
  assert after_.pot = before_.pot + before_.entry_fee,
    format('75b FAILED: paying added %s, expected %s', after_.pot - before_.pot, before_.entry_fee);
  raise notice 'ok   75b paying adds exactly one entry fee';

  -- 75c. a player marked for removal is not in the group and not in the pot.
  update players set pending_delete_at = now()
   where id = 'a0250000-0000-4000-8000-000000000001';
  select * into after_ from league_pot(1);
  assert after_.pot = before_.pot,
    '75c FAILED: a player marked for removal is still counted in the pot';
  assert after_.entered = before_.entered,
    '75c FAILED: a player marked for removal is still counted in the group';
  raise notice 'ok   75c somebody marked for removal counts for neither';

  raise notice '== 75. the pot tracks payment, not enrolment';
end $$;
rollback;

-- ---------------------------------------------------------------- 76. edges
--
-- Rolled back. "A league nobody has entered" has to actually be empty, and
-- earlier suites put entries in most of them.
begin;
delete from league_entries where league_id = 6;
do $$
declare r record; n integer;
begin
  -- A league nobody has entered must return a row of zeroes, not no row at all
  -- — the leaderboard reads [0] of the result and would show "undefined".
  select count(*) into n from league_pot(6);
  assert n = 1, format('76a FAILED: an empty league returned %s rows, expected 1', n);
  select * into r from league_pot(6);
  assert r.paid = 0 and r.entered = 0 and r.pot = 0,
    format('76a FAILED: empty league gave paid=%s entered=%s pot=%s', r.paid, r.entered, r.pot);
  raise notice 'ok   76a a league with no entries returns zeroes, not nothing';

  select count(*) into n from league_pot(9999);
  assert n = 0, '76b FAILED: a league that does not exist returned a row';
  raise notice 'ok   76b a league that does not exist returns nothing';

  assert has_function_privilege('authenticated','league_pot(bigint)','execute'),
    '76c FAILED: players cannot read the pot';
  raise notice 'ok   76c any signed-in player can read it';

  raise notice '== 76. the empty cases behave';
end $$;
rollback;

\echo ''
\echo '  SUITE 22 PASSED'
