-- Test suite 27: what a signed-out visitor can and cannot see.
--
-- The app is being shown to people without accounts. The value of this suite is
-- almost entirely in section 92: the list of things anon must still be refused.
-- A guest view is only as good as the wall around it, and a wall is not worth
-- much untested.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- --------------------------------------------------- 91. a guest can see the league
begin;
do $$
declare n int; lg bigint;
begin
  select id into lg from leagues order by sequence limit 1;

  set local role anon;

  select count(*) into n from public_leagues;
  assert n > 0, '91a FAILED: a guest cannot see any league';
  raise notice 'ok   91a a guest can read the league list';

  select count(*) into n from public_standings;
  raise notice 'ok   91b a guest can read the standings (% rows)', n;

  perform 1 from league_pot(lg);
  raise notice 'ok   91c a guest can read the pot';

  select count(*) into n from gameweek_upsets;
  raise notice 'ok   91d a guest can read the upset card (% rows)', n;

  reset role;
  raise notice '== 91. the showcase screens are readable signed out';
end $$;
rollback;

-- ------------------------------------------- 92. and nothing else, especially not people
begin;
do $$
declare denied text[] := '{}'; got text; lg bigint;
begin
  select id into lg from leagues order by sequence limit 1;
  set local role anon;

  -- Each of these must raise. Anything that does NOT raise is a leak, and the
  -- assert at the end names it.
  begin perform 1 from players limit 1;         denied := denied || 'players';        exception when insufficient_privilege then null; end;
  begin perform 1 from predictions limit 1;     denied := denied || 'predictions';    exception when insufficient_privilege then null; end;
  begin perform 1 from sideline_messages limit 1; denied := denied || 'sideline_messages'; exception when insufficient_privilege then null; end;
  begin perform 1 from settings limit 1;        denied := denied || 'settings';       exception when insufficient_privilege then null; end;
  begin perform 1 from league_entries limit 1;  denied := denied || 'league_entries'; exception when insufficient_privilege then null; end;
  begin perform 1 from standings limit 1;       denied := denied || 'standings';      exception when insufficient_privilege then null; end;
  begin perform 1 from chips limit 1;           denied := denied || 'chips';          exception when insufficient_privilege then null; end;

  reset role;
  assert cardinality(denied) = 0,
    format('92a FAILED: a guest could read %s', array_to_string(denied, ', '));
  raise notice 'ok   92a players, predictions, sideline_messages, settings, entries, chips and raw standings all refused';

  -- The columns, not just the tables. full_name is the one that matters: it is
  -- the difference between a handle somebody chose and their legal name.
  set local role anon;
  begin
    execute 'select full_name from public_standings limit 1';
    reset role;
    assert false, '92b FAILED: full_name is exposed on public_standings';
  exception when undefined_column then
    reset role;
    raise notice 'ok   92b full_name does not exist on the guest standings at all';
  end;

  set local role anon;
  begin
    execute 'select player_id from public_standings limit 1';
    reset role;
    assert false, '92c FAILED: player_id is exposed, which deep-links every profile';
  exception when undefined_column then
    reset role;
    raise notice 'ok   92c nor does player_id';
  end;

  -- settings holds the admin's UPI id. Checked by column as well as by table,
  -- because a future "public settings" view would be the obvious way to leak it.
  set local role anon;
  begin
    execute 'select upi_id from settings limit 1';
    reset role;
    assert false, '92d FAILED: a guest could read the UPI id';
  exception when insufficient_privilege or undefined_table then
    reset role;
    raise notice 'ok   92d the UPI id is unreachable';
  end;

  raise notice '== 92. the wall holds: no people, no money, no chat';
end $$;
rollback;

-- --------------------------------------------------- 93. guests are readers, not writers
begin;
do $$
declare wrote text[] := '{}'; lg bigint;
begin
  select id into lg from leagues order by sequence limit 1;
  set local role anon;

  begin
    insert into predictions (match_id, player_id, home_score, away_score)
    values ((select id from matches limit 1), gen_random_uuid(), 1, 0);
    wrote := wrote || 'predictions';
  exception when others then null; end;

  begin
    update public_standings set points = 999;
    wrote := wrote || 'public_standings';
  exception when others then null; end;

  begin
    insert into sideline_messages (author_id, body) values (gen_random_uuid(), 'hello');
    wrote := wrote || 'sideline_messages';
  exception when others then null; end;

  reset role;
  assert cardinality(wrote) = 0,
    format('93a FAILED: a guest could write to %s', array_to_string(wrote, ', '));
  raise notice 'ok   93a a guest cannot predict, post, or edit the table';

  raise notice '== 93. read only means read only';
end $$;
rollback;

-- --------------------------------------------------- 94. players still see everything
begin;
do $$
declare n int; has_name boolean;
begin
  set local role authenticated;
  -- The guest view must not have cost a signed-in player anything.
  select count(*) into n from standings;
  reset role;
  raise notice 'ok   94a a signed-in player still reads the full standings (% rows)', n;

  select exists (
    select 1 from information_schema.columns
     where table_name = 'standings' and column_name = 'full_name'
  ) into has_name;
  assert has_name, '94b FAILED: full_name was removed from the real standings';
  raise notice 'ok   94b full_name is still there for the people who are allowed it';

  raise notice '== 94. nothing was taken away from the league itself';
end $$;
rollback;

\echo ''
\echo '  SUITE 27 PASSED'
