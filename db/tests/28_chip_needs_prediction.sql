-- Test suite 28: a chip must have a prediction under it.
--
-- The bug: a joker on a match you never predicted scores nothing, because
-- recalculate_scores() builds from predictions and joins chips on afterwards —
-- no prediction, no row, no points. And the chip is still consumed for the
-- gameweek. Section 97 is the one that proves the loss is real.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- ------------------------------------------------- 95. the chip is refused outright
begin;
delete from matches where gameweek = 14;
do $$
declare lg bigint; mid bigint; pid uuid; blocked boolean := false;
begin
  select id into lg from leagues where 14 between first_gw and last_gw;
  select id into pid from players where pending_delete_at is null limit 1;

  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (lg,'chip_a',14,'Arsenal','Chelsea', now() + interval '3 days','scheduled')
  returning id into mid;

  begin
    insert into chips (league_id, player_id, gameweek, kind, match_id)
    values (lg, pid, 14, 'joker', mid);
  exception when check_violation then blocked := true;
  end;
  assert blocked, '95a FAILED: a joker was placed on a match with no prediction';
  raise notice 'ok   95a a joker on an unpredicted match is refused';

  -- With a prediction under it, the same insert is fine.
  insert into predictions (match_id, player_id, home_score, away_score)
  values (mid, pid, 2, 1);
  insert into chips (league_id, player_id, gameweek, kind, match_id)
  values (lg, pid, 14, 'joker', mid);
  raise notice 'ok   95b and accepted once the prediction exists';

  raise notice '== 95. the invariant holds at the database, not just in the page';
end $$;
rollback;

-- ------------------------------------------- 96. and it cannot be MOVED onto a blank match
begin;
delete from matches where gameweek = 14;
do $$
declare lg bigint; m1 bigint; m2 bigint; pid uuid; blocked boolean := false; landed bigint;
begin
  select id into lg from leagues where 14 between first_gw and last_gw;
  select id into pid from players where pending_delete_at is null limit 1;

  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (lg,'chip_b',14,'Arsenal','Chelsea', now() + interval '3 days','scheduled')
  returning id into m1;
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (lg,'chip_c',14,'Leeds','Wolves', now() + interval '3 days','scheduled')
  returning id into m2;

  insert into predictions (match_id, player_id, home_score, away_score) values (m1, pid, 1, 0);
  insert into chips (league_id, player_id, gameweek, kind, match_id)
  values (lg, pid, 14, 'joker', m1);

  -- Moving a chip is an UPDATE of match_id, which is the other way in.
  begin
    update chips set match_id = m2
     where league_id = lg and player_id = pid and gameweek = 14 and kind = 'joker';
  exception when check_violation then blocked := true;
  end;
  assert blocked, '96a FAILED: a joker was MOVED onto a match with no prediction';

  select match_id into landed from chips
   where league_id = lg and player_id = pid and gameweek = 14 and kind = 'joker';
  assert landed = m1, '96a FAILED: the chip did not stay where it was';
  raise notice 'ok   96a a chip cannot be moved onto an unpredicted match, and stays put';

  raise notice '== 96. the update path is guarded too, not only the insert';
end $$;
rollback;

-- ------------------------------------------- 97. what the bug actually cost
begin;
delete from matches where gameweek = 14;
do $$
declare lg bigint; mid bigint; pid uuid; pts int; n int;
begin
  select id into lg from leagues where 14 between first_gw and last_gw;
  select id into pid from players where pending_delete_at is null limit 1;

  insert into matches (league_id, external_id, gameweek, home, away, kickoff,
                       home_score, away_score, status)
  values (lg,'chip_d',14,'Arsenal','Chelsea', now() - interval '1 day', 2,1,'finished')
  returning id into mid;

  -- The state the bug produced: a chip, no prediction. Written with the trigger
  -- disabled, because the point is to show what the old data scored.
  alter table chips disable trigger chips_require_prediction;
  insert into chips (league_id, player_id, gameweek, kind, match_id)
  values (lg, pid, 14, 'joker', mid);
  alter table chips enable trigger chips_require_prediction;

  perform recalculate_scores(lg);
  select coalesce(sum(p.points), 0) into pts
    from predictions p where p.match_id = mid and p.player_id = pid;
  assert pts = 0, format('97a expected 0 points from a chip with no pick, got %s', pts);
  raise notice 'ok   97a reproduced: the joker scored nothing at all';

  -- And it was still spent — a second joker in the same gameweek is refused,
  -- so the player had no way to place it somewhere that would have counted.
  select count(*) into n from chips
   where league_id = lg and player_id = pid and gameweek = 14 and kind = 'joker';
  assert n = 1, '97b FAILED: expected the wasted joker to still occupy the gameweek';
  raise notice 'ok   97b and was still spent for the gameweek';

  raise notice '== 97. silent loss: a chip consumed, no points, no error';
end $$;
rollback;

-- ------------------------------------------- 98. pulling the pick takes the chip with it
begin;
delete from matches where gameweek = 14;
do $$
declare lg bigint; mid bigint; pid uuid; n int;
begin
  select id into lg from leagues where 14 between first_gw and last_gw;
  select id into pid from players where pending_delete_at is null limit 1;

  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (lg,'chip_e',14,'Arsenal','Chelsea', now() + interval '3 days','scheduled')
  returning id into mid;
  insert into predictions (match_id, player_id, home_score, away_score) values (mid, pid, 3, 0);
  insert into chips (league_id, player_id, gameweek, kind, match_id)
  values (lg, pid, 14, 'wildcard', mid);

  delete from predictions where match_id = mid and player_id = pid;

  select count(*) into n from chips where match_id = mid and player_id = pid;
  assert n = 0, '98a FAILED: a chip was left stranded on a match with no prediction';
  raise notice 'ok   98a withdrawing the prediction removed the chip with it';

  raise notice '== 98. the invariant cannot be broken from the other side either';
end $$;
rollback;

\echo ''
\echo '  SUITE 28 PASSED'
