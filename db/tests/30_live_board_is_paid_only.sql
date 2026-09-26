-- Test suite 30: a live leaderboard lists the people who can actually win.
--
-- The bug was not that unpaid players appeared — it was that they appeared
-- *ranked*. league_payouts() has always ranked paid entries only, so the rank
-- a player read off the leaderboard was not the rank that would decide their
-- money. Six players on zero points, one of them paid, all shown joint first.
--
-- A finished league is different. Early Doors had 31 entries and 27 payers and
-- that is what happened; a final table is a record, not a live eligibility
-- list, so 'complete' keeps everybody.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- ------------------------------------- 102. a running league lists paid entries
begin;
do $$
declare lg bigint; payer uuid; freeloader uuid; n integer;
begin
  select id into lg from leagues order by sequence limit 1;
  update leagues set status = 'active' where id = lg;

  select id into payer      from players where pending_delete_at is null order by username limit 1;
  select id into freeloader from players where pending_delete_at is null and id <> payer
                            order by username limit 1;
  assert freeloader is not null, '102 setup FAILED: need two players in the fixtures';

  delete from league_entries where league_id = lg;
  insert into league_entries (league_id, player_id, paid)
  values (lg, payer, true), (lg, freeloader, false);

  select count(*) into n from standings where league_id = lg and player_id = freeloader;
  assert n = 0, '102a FAILED: an unpaid entry is on the live leaderboard';
  raise notice 'ok   102a an unpaid entry is not on a running league''s table';

  select count(*) into n from standings where league_id = lg and player_id = payer;
  assert n = 1, '102b FAILED: a paid entry is missing from the live leaderboard';
  raise notice 'ok   102b a paid entry is';

  -- The point of the whole change: the board and the money agree.
  select count(*) into n from standings where league_id = lg;
  assert n = (select count(*) from league_entries where league_id = lg and paid),
    '102c FAILED: the live table does not have exactly the paid entries on it';
  raise notice 'ok   102c the live table is exactly the paid field';

  raise notice '== 102. while a league runs, the table is the payout field';
end $$;
rollback;

-- ------------------------------------- 103. a finished league keeps everybody
begin;
do $$
declare lg bigint; payer uuid; freeloader uuid; n integer;
begin
  select id into lg from leagues order by sequence limit 1;
  select id into payer      from players where pending_delete_at is null order by username limit 1;
  select id into freeloader from players where pending_delete_at is null and id <> payer
                            order by username limit 1;

  delete from league_entries where league_id = lg;
  insert into league_entries (league_id, player_id, paid)
  values (lg, payer, true), (lg, freeloader, false);

  -- Same two entries, same rows, one status change.
  update leagues set status = 'active' where id = lg;
  select count(*) into n from standings where league_id = lg;
  assert n = 1, format('103a FAILED: expected 1 row while active, got %s', n);

  update leagues set status = 'complete' where id = lg;
  select count(*) into n from standings where league_id = lg;
  assert n = 2, format('103b FAILED: a finished league dropped an entry — got %s of 2', n);
  raise notice 'ok   103a/b a finished league shows everyone who entered it';

  raise notice '== 103. history is not rewritten when the whistle goes';
end $$;
rollback;

-- ------------------------- 104. displayed rank and payout rank are the same rank
begin;
do $$
declare lg bigint; mid bigint; gw integer;
        a uuid; b uuid; c uuid;
        board_rank integer; money_rank integer;
begin
  select id, first_gw into lg, gw from leagues order by sequence limit 1;
  update leagues set status = 'active', entry_fee = 500 where id = lg;

  select id into a from players where pending_delete_at is null order by username offset 0 limit 1;
  select id into b from players where pending_delete_at is null order by username offset 1 limit 1;
  select id into c from players where pending_delete_at is null order by username offset 2 limit 1;
  assert c is not null, '104 setup FAILED: need three players in the fixtures';

  delete from league_entries where league_id = lg;
  -- b has not paid and, crucially, is the one with the most points. Before this
  -- change b sat at rank 1 on the screen while the money went to a.
  insert into league_entries (league_id, player_id, paid)
  values (lg, a, true), (lg, b, false), (lg, c, true);

  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status, home_score, away_score)
  values (lg, 'pbo_a', gw, 'Arsenal', 'Chelsea', now() - interval '2 days', 'finished', 2, 0)
  returning id into mid;

  insert into predictions (match_id, player_id, home_score, away_score, points)
  values (mid, a, 2, 0, 5), (mid, b, 3, 0, 10), (mid, c, 0, 0, 0);

  select rank into board_rank from standings where league_id = lg and player_id = a;
  select rank into money_rank
    from league_payouts(lg) where player_id = a;

  assert board_rank = money_rank,
    format('104a FAILED: the leaderboard says rank %s, the payout says rank %s',
           board_rank, money_rank);
  assert board_rank = 1,
    format('104b FAILED: the top paid entry is not rank 1 on the board (got %s)', board_rank);
  raise notice 'ok   104a/b the rank on the board is the rank that gets paid';

  raise notice '== 104. one ranking, not two';
end $$;
rollback;

-- ------------------------------ 105. the cascade did not take player_history
begin;
do $$
declare lg bigint; pid uuid; n integer;
begin
  -- 0034 drops `standings` CASCADE, which silently takes every view built on
  -- it. player_history is one, and nothing else in the suite reads it, so its
  -- disappearance would have shipped quietly and emptied the profile page.
  assert to_regclass('public.player_history') is not null,
    '105a FAILED: player_history no longer exists — the cascade in 0034 ate it';
  raise notice 'ok   105a player_history survived the cascade';

  select id into lg from leagues order by sequence limit 1;
  select id into pid from players where pending_delete_at is null order by username limit 1;

  delete from league_entries where league_id = lg;
  insert into league_entries (league_id, player_id, paid) values (lg, pid, false);
  update leagues set status = 'complete' where id = lg;

  select count(*) into n from player_history where league_id = lg and player_id = pid;
  assert n = 1,
    '105b FAILED: a finished league is missing from a player''s history';
  raise notice 'ok   105b and still reports a finished season';

  raise notice '== 105. the dependent views came back';
end $$;
rollback;

\echo ''
\echo '  SUITE 30 PASSED'
