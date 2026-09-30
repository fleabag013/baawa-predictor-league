-- Test suite 32: the odds allowance cannot be spent to zero (0037).
--
-- On 30 Sep the key had used 500 of 500 credits and odds had been dead for
-- five weeks. These pin the guard: below the floor the sync stops asking for
-- the rest of the month, and a new month gets exactly one try.
\set ON_ERROR_STOP on
set client_min_messages = notice;

begin;
do $$
declare st text;
begin
  -- 109a. nothing known about credits: behaviour is exactly as before 0037.
  update settings set odds_refreshed_at = null,
                      odds_credits_remaining = null, odds_credits_at = null;
  assert odds_due(), '109a FAILED: unknown credits blocked a first call';
  raise notice 'ok   109a credits unknown -> the old cadence decides';

  -- 109b. at the floor exactly, still allowed.
  perform record_odds_credits(odds_credit_floor());
  assert odds_due(), '109b FAILED: exactly the floor was treated as below it';
  raise notice 'ok   109b 20 left -> still calls';

  -- 109c. one below, paused, and the reason says so.
  perform record_odds_credits(odds_credit_floor() - 1);
  assert not odds_due(), '109c FAILED: called with credits below the floor';
  st := odds_status();
  assert st like 'paused:%19 credits left%', format('109c FAILED: status was %s', st);
  raise notice 'ok   109c 19 left -> paused: "%"', st;

  -- 109d. zero is below the floor too. The 30 Sep state.
  perform record_odds_credits(0);
  assert not odds_due(), '109d FAILED: called with no credits left';
  raise notice 'ok   109d 0 left -> paused';

  -- 109e. a count recorded LAST month does not hold this month: one try, to
  -- find out whether the allowance has reset.
  update settings set odds_credits_at = date_trunc('month', now()) - interval '1 day';
  assert odds_due(), '109e FAILED: a new month did not get its one try';
  raise notice 'ok   109e last month''s count -> one call allowed to read the new one';

  -- 109f. and that try reporting a reset allowance reopens normal service.
  perform record_odds_credits(500);
  update settings set odds_refreshed_at = now();
  assert odds_status() = 'not due', format('109f FAILED: status was %s', odds_status());
  update settings set odds_refreshed_at = now() - interval '13 hours';
  assert odds_due(), '109f FAILED: a full allowance did not resume the cadence';
  raise notice 'ok   109f 500 left -> back on the normal 12h / 2h cadence';

  -- 109g. a NULL from a response with no header changes nothing.
  perform record_odds_credits(null);
  assert (select odds_credits_remaining from settings) = 500,
    '109g FAILED: a missing header wiped the known count';
  raise notice 'ok   109g no header -> the last known count stands';
  raise notice '== 109. below 20 credits the sync stops asking until next month';
end $$;
rollback;

-- ------------------------------------------------ 110. only the server records credits
begin;
do $$
declare refused int := 0;
begin
  set local role authenticated;
  begin perform record_odds_credits(999); exception when insufficient_privilege then refused := refused + 1; end;
  reset role;
  set local role anon;
  begin perform record_odds_credits(999); exception when insufficient_privilege then refused := refused + 1; end;
  reset role;
  assert refused = 2, '110a FAILED: a player could reopen the odds by claiming credits';
  raise notice 'ok   110a players and guests cannot write the credit count';
end $$;
rollback;

\echo ''
\echo '  SUITE 32 PASSED'
