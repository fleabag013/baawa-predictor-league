-- Test suite 17: the club badge.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- ---------------------------------------------------------------- 55. derived list
do $$
declare n int; v_crest text;
begin
  -- Clubs come from the fixture list, so a team that appears in a fixture is
  -- selectable without anybody adding it by hand.
  insert into matches (league_id, external_id, gameweek, home, away,
                       home_logo, away_logo, kickoff, status)
  values (1,'cl_1',12,'Sunderland','Leeds',
          'https://crests.example/sun.png','https://crests.example/lee.png',
          now() + interval '20 days','scheduled');
  perform refresh_clubs();

  select count(*) into n from clubs where name in ('Sunderland','Leeds');
  assert n = 2, format('55a FAILED: %s of 2 newly-seen clubs made the list', n);
  select crest into v_crest from clubs where name = 'Sunderland';
  assert v_crest = 'https://crests.example/sun.png',
    format('55a FAILED: crest not carried, got %s', v_crest);
  raise notice 'ok   55a a promoted club appears from its first fixture, with its crest';

  -- A feed that has not caught up must not blank a crest we already have —
  -- same rule as scores in sync_matches.
  update matches set home_logo = null where external_id = 'cl_1';
  perform refresh_clubs();
  select crest into v_crest from clubs where name = 'Sunderland';
  assert v_crest = 'https://crests.example/sun.png',
    '55b FAILED: a null from the feed wiped a crest we already had';
  raise notice 'ok   55b a null crest from the feed does not erase the stored one';

  raise notice '== 55. the club list is derived, so August needs no code change';
end $$;

-- ---------------------------------------------------------------- 56. picking one
do $$
declare caught boolean; got text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111', true);

  update players set club = 'Sunderland' where id = auth.uid();
  select club into got from players where id = auth.uid();
  assert got = 'Sunderland', format('56a FAILED: club not saved, got %s', got);
  raise notice 'ok   56a a player can set their own club';

  -- 56b. but not somebody else's
  update players set club = 'Leeds' where id = '22222222-2222-2222-2222-222222222222';
  assert (select club from players where id = '22222222-2222-2222-2222-222222222222') is distinct from 'Leeds',
    '56b FAILED: a player set another player''s club';
  raise notice 'ok   56b cannot set another player''s club';

  -- 56c. and not a club that does not exist
  caught := false;
  begin
    update players set club = 'Real Madrid' where id = auth.uid();
  exception when foreign_key_violation then caught := true; end;
  assert caught, '56c FAILED: a club outside the competition was accepted';
  raise notice 'ok   56c a club that is not in the league -> rejected by the FK';

  reset role;
  raise notice '== 56. own club only, and only a real one';
end $$;

-- ---------------------------------------------------------------- 57. it shows up
do $$
declare r record; n int;
begin
  select club, club_crest into r from standings
   where username = 'flea' and league_id = 1;
  assert r.club = 'Sunderland',
    format('57a FAILED: leaderboard shows club %s', coalesce(r.club,'(null)'));
  assert r.club_crest = 'https://crests.example/sun.png',
    '57a FAILED: leaderboard has the club but not the crest';
  raise notice 'ok   57a club and crest reach the leaderboard';

  -- Somebody who has not picked one must still appear, with nulls.
  select count(*) into n from standings
   where league_id = 1 and club is null;
  assert n >= 1, '57b FAILED: players without a club vanished from the leaderboard';
  raise notice 'ok   57b players with no club still appear, with an empty slot';

  raise notice '== 57. the badge rides along without changing who is listed';
end $$;

-- ---------------------------------------------------------------- 58. renames
do $$
declare got text;
begin
  -- football-data adjusts shortNames from time to time. Without ON UPDATE
  -- CASCADE that rename would orphan every player who picked them.
  update clubs set name = 'Sunderland AFC' where name = 'Sunderland';
  select club into got from players where id = '11111111-1111-1111-1111-111111111111';
  assert got = 'Sunderland AFC',
    format('58 FAILED: a club rename orphaned the player, club is now %s', coalesce(got,'(null)'));
  raise notice 'ok   58 a club rename follows through to everyone who picked it';
  update clubs set name = 'Sunderland' where name = 'Sunderland AFC';
  raise notice '== 58. renaming a club does not silently unpick it for people';
end $$;

\echo ''
\echo '  SUITE 17 PASSED'
