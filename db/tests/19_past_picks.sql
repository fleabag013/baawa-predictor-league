-- Test suite 19: past predictions on the profile — and, above all, that the
-- page cannot be used to read a rival's picks before kickoff.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- ---------------------------------------------------------------- seed
insert into matches (league_id, external_id, gameweek, home, away, kickoff,
                     home_score, away_score, status) values
  (1,'pp_done', 1,'Arsenal','Chelsea',   now() - interval '2 days', 2, 1, 'finished'),
  (1,'pp_soon', 2,'Everton','Fulham',    now() + interval '5 days', null, null, 'scheduled');

insert into predictions (match_id, player_id, home_score, away_score, points)
select m.id, '11111111-1111-1111-1111-111111111111', 2, 1, 5
  from matches m where m.external_id = 'pp_done';

-- The rival picked BOTH: one played, one still to come.
insert into predictions (match_id, player_id, home_score, away_score, points)
select m.id, '22222222-2222-2222-2222-222222222222', 0, 3, 0
  from matches m where m.external_id = 'pp_done';
insert into predictions (match_id, player_id, home_score, away_score)
select m.id, '22222222-2222-2222-2222-222222222222', 4, 0
  from matches m where m.external_id = 'pp_soon';

-- ---------------------------------------------------------------- 63. own history
do $$
declare r record; n integer;
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111', true);

  select * into r from player_picks
   where player_id = auth.uid() and match_id = (select id from matches where external_id='pp_done');
  assert found, '63a FAILED: a player cannot see their own played pick';
  assert r.pick_home = 2 and r.pick_away = 1,
    format('63a FAILED: pick came back as %s-%s', r.pick_home, r.pick_away);
  assert r.home_score = 2 and r.away_score = 1,
    '63a FAILED: the actual result is not alongside the pick';
  assert r.points = 5, format('63a FAILED: points came back as %s', r.points);
  assert r.league_name is not null and r.gameweek = 1,
    '63a FAILED: the row cannot be filed under a league and gameweek';
  raise notice 'ok   63a own pick, result, points, league and gameweek all present';

  -- The chips from suite 1 must travel with the pick, or the history misreads
  -- a 10-point joker week as an ordinary one.
  select count(*) into n from player_picks
   where player_id = auth.uid() and chip is not null;
  assert n >= 2, format('63b FAILED: %s picks carry a chip, expected at least 2', n);
  raise notice 'ok   63b chips travel with the pick';

  reset role;
  raise notice '== 63. a player''s own history is complete';
end $$;

-- ---------------------------------------------------------------- 64. the leak test
do $$
declare n integer;
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111', true);

  -- 64a. THE one that matters. The profile page takes a player_id straight from
  -- the URL, so this query is trivially reachable for any rival at any time.
  select count(*) into n from player_picks
   where player_id = '22222222-2222-2222-2222-222222222222'
     and match_id = (select id from matches where external_id='pp_soon');
  assert n = 0,
    '64a FAILED: a rival''s pick on an unplayed match is readable from their profile — the whole game is over';
  raise notice 'ok   64a a rival''s unplayed pick is invisible';

  -- 64b. but their played ones are public, which is the point of the page
  select count(*) into n from player_picks
   where player_id = '22222222-2222-2222-2222-222222222222'
     and match_id = (select id from matches where external_id='pp_done');
  assert n = 1, '64b FAILED: a rival''s played pick is hidden, so the history is useless';
  raise notice 'ok   64b a rival''s played pick is visible';

  -- 64c. and my own not-yet-locked pick is out too. RLS would allow it — the
  -- view's lock_at guard is what keeps "past predictions" meaning past.
  insert into predictions (match_id, player_id, home_score, away_score)
  select m.id, auth.uid(), 1, 1 from matches m where m.external_id = 'pp_soon';
  select count(*) into n from player_picks
   where player_id = auth.uid()
     and match_id = (select id from matches where external_id='pp_soon');
  assert n = 0, '64c FAILED: an unplayed pick showed up in the past-predictions list';
  raise notice 'ok   64c even your own unplayed pick is not "past"';

  reset role;
  raise notice '== 64. the profile cannot be used to scout unlocked picks';
end $$;

-- ---------------------------------------------------------------- 65. the tab strip
do $$
declare r record; n integer;
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111', true);

  select * into r from player_pick_leagues('11111111-1111-1111-1111-111111111111') limit 1;
  assert found, '65a FAILED: no league tab for a player who has picks';
  assert r.picks > 0 and r.league_name is not null,
    format('65a FAILED: tab came back as %s picks in %s', r.picks, r.league_name);
  raise notice 'ok   65a a league the player has picked in gets a tab';

  -- The counts have to agree with the rows the tab will show, or the tab
  -- promises eight matches and the panel underneath lists six.
  select count(*) into n from player_picks
   where player_id = '11111111-1111-1111-1111-111111111111' and league_id = r.league_id;
  assert n = r.picks,
    format('65b FAILED: tab says %s picks, the list has %s', r.picks, n);
  raise notice 'ok   65b the tab count matches the rows underneath it';

  -- 65c. the same function, asked about the rival, must obey the same limits.
  -- Derived from the view rather than written as a number: earlier suites leave
  -- the rival with picks of their own, and a hardcoded total here would be
  -- testing this suite's bookkeeping instead of the function's behaviour.
  select coalesce(sum(picks), 0) into n
    from player_pick_leagues('22222222-2222-2222-2222-222222222222');
  assert n = (select count(*) from player_picks
               where player_id = '22222222-2222-2222-2222-222222222222'),
    format('65c FAILED: rival tab counts %s picks, the view shows %s', n,
           (select count(*) from player_picks
             where player_id = '22222222-2222-2222-2222-222222222222'));
  assert not exists (
    select 1 from player_pick_leagues('22222222-2222-2222-2222-222222222222') g
      join matches m on m.league_id = g.league_id
     where m.external_id = 'pp_soon' and m.lock_at > now()
       and g.picks > (select count(*) from player_picks
                       where player_id = '22222222-2222-2222-2222-222222222222'
                         and league_id = g.league_id)),
    '65c FAILED: the tab count includes a pick the view will not show';
  raise notice 'ok   65c another player''s tab counts exactly what their list shows';

  reset role;
  raise notice '== 65. tabs agree with what is behind them';
end $$;

delete from predictions where match_id in
  (select id from matches where external_id in ('pp_done','pp_soon'));
delete from matches where external_id in ('pp_done','pp_soon');

\echo ''
\echo '  SUITE 19 PASSED'
