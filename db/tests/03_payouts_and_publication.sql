-- Test suite 3: tied-prize splitting and chat publication.
-- Assumes 0001 + 0002 + 0003 applied. Independent of suites 1 and 2.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- Four players, four leagues (3,4,5,6), entry fee 500 -> pot 2000 per league.
insert into auth.users (id, email, raw_user_meta_data) values
  ('dddddddd-0000-0000-0000-00000000000a','p1@x','{"username":"pat"}'),
  ('dddddddd-0000-0000-0000-00000000000b','p2@x','{"username":"quin"}'),
  ('dddddddd-0000-0000-0000-00000000000c','p3@x','{"username":"rae"}'),
  ('dddddddd-0000-0000-0000-00000000000d','p4@x','{"username":"sol"}');

update leagues set entry_fee = 500 where sequence between 3 and 6;

insert into league_entries (league_id, player_id, paid)
select l.id, pl.id, true
from leagues l cross join players pl
where l.sequence between 3 and 6
  and pl.username in ('pat','quin','rae','sol');

-- Five finished 2-1 matches per league. A player's score is 3 x (correct picks),
-- so point totals are controlled exactly by how many they get right.
insert into matches (league_id, external_id, gameweek, home, away, kickoff, home_score, away_score, status)
select l.id, 'pay_'||l.sequence||'_'||g, 10, 'H'||g, 'A'||g,
       now() - interval '2 days', 2, 1, 'finished'
from leagues l cross join generate_series(1,5) g
where l.sequence between 3 and 6;

-- correct_count per (league sequence, username)
create temp table plan(seq int, username text, correct int);
insert into plan values
  -- L3: two tie for 1st
  (3,'pat',5),(3,'quin',5),(3,'rae',4),(3,'sol',3),
  -- L4: two tie for 2nd
  (4,'pat',5),(4,'quin',4),(4,'rae',4),(4,'sol',3),
  -- L5: two tie for 3rd
  (5,'pat',5),(5,'quin',4),(5,'rae',3),(5,'sol',3),
  -- L6: three tie for 1st
  (6,'pat',5),(6,'quin',5),(6,'rae',5),(6,'sol',3);

-- 3-0 is a correct outcome (3 pts); 0-4 is wrong (0 pts).
insert into predictions (match_id, player_id, home_score, away_score)
select m.id, pl.id,
       case when g.n <= pn.correct then 3 else 0 end,
       case when g.n <= pn.correct then 0 else 4 end
from plan pn
join leagues l  on l.sequence = pn.seq
join players pl on pl.username = pn.username
join generate_series(1,5) g(n) on true
join matches m on m.league_id = l.id
              and m.external_id = 'pay_'||pn.seq||'_'||g.n;

do $$
declare l bigint;
begin
  for l in select id from leagues where sequence between 3 and 6 loop
    perform recalculate_scores(l);
  end loop;
end $$;

-- ---------------------------------------------------------------- 9. tied payouts
do $$
declare r record; lid bigint; got int; want int; total_paid int;
begin
  -- 9a. two tie for 1st -> 37.5% each (750), next player 3rd on 10% (200)
  select id into lid from leagues where sequence = 3;
  for r in select * from league_payouts(lid) loop
    raise notice '     L3 % | rank % | % pts | %% % | Rs %',
      rpad(coalesce(r.username,'-'),20), coalesce(r.rank::text,'-'),
      coalesce(r.points::text,'-'), coalesce(r.share_pc::text,'-'), r.payout;
  end loop;
  -- Expectations are DERIVED from the league's prize_pc (0035), not restated. An earlier version
  -- hardcoded 750/750/200/0, so changing the admin cut broke a payout test that
  -- had nothing to do with the change and said nothing useful about it.
  select floor(2000 * (prize_pc[1] + prize_pc[2]) / 200.0) into want from leagues where id = lid;
  select payout into got from league_payouts(lid) where username='pat';
  assert got = want, format('9a FAILED: tied winner got %s, expected %s', got, want);
  select payout into got from league_payouts(lid) where username='quin';
  assert got = want, format('9a FAILED: other tied winner got %s, expected %s', got, want);
  select floor(2000 * prize_pc[3] / 100.0) into want from leagues where id = lid;
  select payout into got from league_payouts(lid) where username='rae';
  assert got = want, format('9a FAILED: third place got %s, expected %s', got, want);
  select payout into got from league_payouts(lid) where username='sol';
  assert got = 0, format('9a FAILED: fourth place got %s, expected 0', got);
  raise notice 'ok   9a two tie for 1st -> top two pool 1st+2nd, third paid in full';

  -- 9b. two tie for 2nd -> 1000, then 17.5% each (350)
  select id into lid from leagues where sequence = 4;
  select payout into got from league_payouts(lid) where username='pat';
  assert got = 1000, format('9b FAILED: winner got %s, expected 1000', got);
  select floor(2000 * (prize_pc[2] + prize_pc[3]) / 200.0) into want from leagues where id = lid;
  select payout into got from league_payouts(lid) where username='quin';
  assert got = want, format('9b FAILED: tied 2nd got %s, expected %s', got, want);
  select payout into got from league_payouts(lid) where username='rae';
  assert got = want, format('9b FAILED: other tied 2nd got %s, expected %s', got, want);
  raise notice 'ok   9b two tie for 2nd -> they pool 2nd+3rd and split it';

  -- 9c. two tie for 3rd -> 1000, 500, then 5% each (100)
  select id into lid from leagues where sequence = 5;
  select floor(2000 * prize_pc[3] / 200.0) into want from leagues where id = lid;
  select payout into got from league_payouts(lid) where username='rae';
  assert got = want, format('9c FAILED: tied 3rd got %s, expected %s', got, want);
  select payout into got from league_payouts(lid) where username='sol';
  assert got = want, format('9c FAILED: other tied 3rd got %s, expected %s', got, want);
  raise notice 'ok   9c two tie for 3rd -> half of third place each';

  -- 9d. three tie for 1st -> (50+25+10)/3 = 28.3333% -> floor 566 each, 4th gets nothing
  select id into lid from leagues where sequence = 6;
  select floor(2000 * (prize_pc[1] + prize_pc[2] + prize_pc[3]) / 300.0) into want from leagues where id = lid;
  select payout into got from league_payouts(lid) where username='pat';
  assert got = want, format('9d FAILED: three-way tied winner got %s, expected %s', got, want);
  select payout into got from league_payouts(lid) where username='sol';
  assert got = 0, format('9d FAILED: 4th got %s with the podium pooled, expected 0', got);
  raise notice 'ok   9d three tie for 1st -> whole podium pooled three ways, nobody else paid';

  -- 9e. nothing is invented or lost: payouts + admin/rounding row = the pot
  select sum(payout) into total_paid from league_payouts(lid);
  assert total_paid = 2000, format('9e FAILED: payouts sum to %s, pot is 2000', total_paid);
  select 2000 - 3 * floor(2000 * (prize_pc[1] + prize_pc[2] + prize_pc[3]) / 300.0) into want
    from leagues where id = lid;
  select payout into got from league_payouts(lid) where username = '(admin + rounding)';
  assert got = want,
    format('9e FAILED: admin+rounding row is %s, expected %s', got, want);
  raise notice 'ok   9e everything reconciles to the pot, rounding visible not hidden';

  raise notice '== 9. payouts: tied ranks pool their prize positions and split equally';
end $$;

-- ---------------------------------------------------------------- 10. publication
do $$
declare m_locked bigint; m_open bigint; n int; caught boolean;
begin
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status) values
    (3,'pub_locked',11,'Wolves','Burnley', now() + interval '30 minutes','scheduled'),
    (3,'pub_open',  11,'Luton','Norwich',  now() + interval '6 hours',   'scheduled');
  select id into m_locked from matches where external_id='pub_locked';
  select id into m_open   from matches where external_id='pub_open';

  insert into predictions (match_id, player_id, home_score, away_score)
  select m_locked, id, 2, 0 from players where username in ('pat','quin');
  insert into predictions (match_id, player_id, home_score, away_score)
  select m_open, id, 1, 1 from players where username in ('pat','quin');

  -- 10a. the locked match is queued for the chat job; the open one is not
  select count(*) into n from chat_pending_picks where match_id = m_locked;
  assert n = 1, '10a FAILED: locked match not queued for publication';
  select count(*) into n from chat_pending_picks where match_id = m_open;
  assert n = 0, '10a FAILED: an unlocked match was queued for publication';
  raise notice 'ok   10a only locked, unpublished matches are queued';

  -- 10b. match_picks exposes the locked picks and hides the unlocked ones
  select count(*) into n from match_picks where match_id = m_locked;
  assert n = 2, format('10b FAILED: %s picks visible on a locked match, expected 2', n);
  select count(*) into n from match_picks where match_id = m_open;
  assert n = 0, format('10b FAILED: %s picks visible on an unlocked match, expected 0', n);
  raise notice 'ok   10b match_picks shows locked picks only';

  -- 10c. marking it published removes it from the queue
  update matches set picks_published_at = now() where id = m_locked;
  select count(*) into n from chat_pending_picks where match_id = m_locked;
  assert n = 0, '10c FAILED: published match still queued (would double-post)';
  raise notice 'ok   10c publishing dequeues it -> no double posting';

  -- 10d. a player cannot mark a match published
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','dddddddd-0000-0000-0000-00000000000a', true);
  caught := false;
  begin
    update matches set picks_published_at = null where id = m_locked;
  exception when insufficient_privilege then caught := true; end;
  assert caught, '10d FAILED: a player was able to write matches.picks_published_at';
  reset role;
  raise notice 'ok   10d player writing picks_published_at -> denied';

  raise notice '== 10. publication: locked picks queue once, post once, players cannot touch it';
end $$;

\echo ''
\echo '  SUITE 3 PASSED'
