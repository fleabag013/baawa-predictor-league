-- Test suite 34: rank movement — where each player stood before this gameweek.
--
-- The leaderboard draws a green arrow for a climb, a red one for a drop and
-- nothing for a held place. It compares `rank` with `prev_rank`, the rank
-- before the current gameweek (the latest one with a finished match).
\set ON_ERROR_STOP on
set client_min_messages = notice;

begin;
do $$
declare lg bigint; r record; n integer;
begin
  -- League 6 with nothing in it but what this suite puts there.
  select id into lg from leagues where sequence = 6;
  update leagues set status = 'active' where id = lg;
  delete from matches        where league_id = lg;
  delete from league_entries where league_id = lg;

  insert into auth.users (id, email, raw_user_meta_data) values
    ('0d0d0d0d-3400-0000-0000-00000000000a','mv1@x','{"username":"mv_ali"}'),
    ('0d0d0d0d-3400-0000-0000-00000000000b','mv2@x','{"username":"mv_bo"}'),
    ('0d0d0d0d-3400-0000-0000-00000000000c','mv3@x','{"username":"mv_cy"}');
  insert into league_entries (league_id, player_id, paid)
  select lg, id, true from players where username in ('mv_ali','mv_bo','mv_cy');

  -- GW31: two results. ali calls both exactly (10), bo gets both outcomes (6),
  -- cy gets nothing. GW32 is still to play.
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, home_score, away_score, status) values
    (lg,'mv_1',31,'H1','A1', now() - interval '9 days', 2,1,'finished'),
    (lg,'mv_2',31,'H2','A2', now() - interval '9 days', 2,1,'finished'),
    (lg,'mv_3',32,'H3','A3', now() + interval '1 day',  null,null,'scheduled'),
    (lg,'mv_4',32,'H4','A4', now() + interval '1 day',  null,null,'scheduled');

  insert into predictions (match_id, player_id, home_score, away_score)
  select m.id, p.id, v.h, v.a
    from (values ('mv_1','mv_ali',2,1), ('mv_2','mv_ali',2,1),
                 ('mv_1','mv_bo', 1,0), ('mv_2','mv_bo', 1,0),
                 ('mv_1','mv_cy', 0,1), ('mv_2','mv_cy', 0,1),
                 ('mv_3','mv_ali',0,2), ('mv_4','mv_ali',1,1),
                 ('mv_3','mv_cy', 0,3), ('mv_4','mv_cy', 0,3),
                 ('mv_3','mv_bo', 2,0), ('mv_4','mv_bo', 2,0)) v(ext, uname, h, a)
    join matches m on m.external_id = v.ext
    join players p on p.username   = v.uname;
  perform recalculate_scores(lg);

  -- 112a. The league's first gameweek has nothing to compare against.
  select count(*) into n from standings where league_id = lg and prev_rank is not null;
  assert n = 0, '112a FAILED: prev_rank is set in a league''s first gameweek';
  select count(*) into n from standings where league_id = lg;
  assert n = 3, format('112a FAILED: expected 3 rows, got %s', n);
  raise notice 'ok   112a no arrows in the first gameweek';

  -- 112b. GW32 is played: both 0-3. cy calls both exactly (+10 -> 10), ali
  -- gets one outcome (+3 -> 13), bo gets nothing (6).
  -- Before GW32: ali 1, bo 2, cy 3.   After: ali 1, cy 2, bo 3.
  update matches set home_score = 0, away_score = 3, status = 'finished',
                     kickoff = now() - interval '2 days'
   where external_id in ('mv_3','mv_4');
  perform recalculate_scores(lg);

  for r in select username, rank, prev_rank from standings where league_id = lg loop
    if r.username = 'mv_ali' then
      assert r.rank = 1 and r.prev_rank = 1, format('112b FAILED: ali %s from %s', r.rank, r.prev_rank);
    elsif r.username = 'mv_cy' then
      assert r.rank = 2 and r.prev_rank = 3, format('112b FAILED: cy %s from %s', r.rank, r.prev_rank);
    elsif r.username = 'mv_bo' then
      assert r.rank = 3 and r.prev_rank = 2, format('112b FAILED: bo %s from %s', r.rank, r.prev_rank);
    end if;
  end loop;
  raise notice 'ok   112b a climb, a drop and a held place come out as such';

  -- 112c. A GW33 fixture that has not been played does not move the
  -- comparison point. The arrows still show what GW32 did.
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (lg,'mv_5',33,'H5','A5', now() + interval '3 days','scheduled');
  select prev_rank into n from standings where league_id = lg and username = 'mv_cy';
  assert n = 3, format('112c FAILED: an unplayed GW33 fixture moved cy''s prev_rank to %s', n);
  raise notice 'ok   112c an unplayed fixture in the next gameweek changes nothing';

  -- 112d. Signed-out visitors get the arrows too.
  select prev_rank into n from public_standings where league_id = lg and username = 'mv_bo';
  assert n = 2, format('112d FAILED: public_standings prev_rank for bo is %s', n);
  raise notice 'ok   112d the guest table carries prev_rank';

  -- 112e. Players level before the gameweek share a previous place.
  update predictions set home_score = 2, away_score = 1
   where player_id = (select id from players where username = 'mv_bo')
     and match_id in (select id from matches where external_id in ('mv_1','mv_2'));
  perform recalculate_scores(lg);
  select count(*) into n from standings
   where league_id = lg and username in ('mv_ali','mv_bo') and prev_rank = 1;
  assert n = 2, '112e FAILED: two players level before the gameweek did not share 1st';
  raise notice 'ok   112e players level before the gameweek share the previous place';

  raise notice '== 112. prev_rank is the table before the current gameweek';
end $$;
rollback;

\echo
\echo '  SUITE 34 PASSED'
