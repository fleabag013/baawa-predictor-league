-- Test suite 25: upset of the gameweek — the result the market least expected.
\set ON_ERROR_STOP on
set client_min_messages = notice;

begin;
-- A clean gameweek of our own, so the answer is arithmetic rather than a guess
-- about what earlier suites left lying around. The ups_ prefix matters too:
-- external_id is globally unique and suite 7 already owns up_a and up_b.
delete from matches where gameweek = 12;
do $$
declare lg bigint; r record; base timestamptz;
begin
  select id into lg from leagues where 12 between first_gw and last_gw;
  base := now() - interval '3 days';

  -- Three finished matches. The middle one is the shock: the away side were
  -- priced at 11.00, about 8%, and won.
  insert into matches (league_id, external_id, gameweek, home, away, kickoff,
                       home_score, away_score, status,
                       odds_home, odds_draw, odds_away) values
    (lg,'ups_a',12,'Arsenal','Burnley',  base,                    3,0,'finished', 1.20, 7.00, 15.00),
    (lg,'ups_b',12,'Everton','Liverpool',base + interval '2 hours',2,1,'finished', 6.50, 4.30, 1.55),
    (lg,'ups_c',12,'Leeds','Fulham',     base + interval '4 hours',1,1,'finished', 2.40, 3.30,  3.10);

  select * into r from gameweek_upsets where league_id = lg and gameweek = 12;
  assert found, '84a FAILED: no upset produced for a finished gameweek';
  assert r.match_id = (select id from matches where external_id = 'ups_b'),
    format('84a FAILED: picked %s v %s instead of the shock', r.home, r.away);
  raise notice 'ok   84a the least likely result wins, not the biggest scoreline';

  -- Arsenal 3-0 is the FATTEST margin and the most likely result. A naive
  -- "biggest win" metric would have chosen it; this one must not.
  assert r.home <> 'Arsenal', '84a FAILED: the routine thrashing was called an upset';

  -- 1/6.50 = .15385, 1/4.30 = .23256, 1/1.55 = .64516, sum = 1.03157
  -- .15385 / 1.03157 = 14.9%.  The overround is that 1.03157: the three raw
  -- chances add to 103%, and dividing by the sum is what removes it.
  assert r.chance_pc between 14.7 and 15.1,
    format('84b FAILED: chance came out at %s%%, expected 14.9', r.chance_pc);
  assert r.outcome = 'home', format('84b FAILED: outcome recorded as %s', r.outcome);
  raise notice 'ok   84b the chance is the margin-free number the odds bar shows: %', r.chance_pc;

  assert r.gameweek_complete is true, '84c FAILED: a fully finished gameweek was not marked complete';
  raise notice 'ok   84c the gameweek is marked complete';

  -- An unplayed match in the same week flips that flag, so the client can say
  -- "so far" instead of announcing a winner at half time on Saturday.
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status,
                       odds_home, odds_draw, odds_away)
  values (lg,'ups_d',12,'Chelsea','Spurs', now() + interval '2 days','scheduled', 2.0, 3.4, 3.8);
  select * into r from gameweek_upsets where league_id = lg and gameweek = 12;
  assert r.gameweek_complete is false, '84c FAILED: an unplayed fixture did not clear the flag';
  raise notice 'ok   84c one unplayed fixture marks the round unfinished';

  raise notice '== 84. the upset is the least likely result, priced before kickoff';
end $$;
rollback;

-- ---------------------------------------------------------------- 85. who called it
begin;
delete from matches where gameweek = 12;
do $$
declare lg bigint; r record;
begin
  select id into lg from leagues where 12 between first_gw and last_gw;

  insert into matches (league_id, external_id, gameweek, home, away, kickoff,
                       home_score, away_score, status, odds_home, odds_draw, odds_away)
  values (lg,'ups_x',12,'Everton','Liverpool', now() - interval '2 days',
          2,1,'finished', 6.50, 4.30, 1.55);

  -- flea calls it exactly; rival gets the outcome but not the score;
  -- lurker backs the favourite and gets nothing.
  insert into predictions (match_id, player_id, home_score, away_score)
  select id, '11111111-1111-1111-1111-111111111111', 2, 1 from matches where external_id='ups_x';
  insert into predictions (match_id, player_id, home_score, away_score)
  select id, '22222222-2222-2222-2222-222222222222', 3, 0 from matches where external_id='ups_x';
  insert into predictions (match_id, player_id, home_score, away_score)
  select id, '33333333-3333-3333-3333-333333333333', 0, 2 from matches where external_id='ups_x';

  select * into r from gameweek_upsets where league_id = lg and gameweek = 12;

  assert r.callers @> array['flea','rival'] and not (r.callers @> array['lurker']),
    format('85a FAILED: callers came back as %s', r.callers);
  assert array_length(r.callers, 1) = 2,
    format('85a FAILED: %s callers, expected 2', array_length(r.callers, 1));
  raise notice 'ok   85a everyone who called the OUTCOME is credited, not just exact scores';

  assert r.exact_callers = array['flea'],
    format('85b FAILED: exact callers came back as %s', r.exact_callers);
  raise notice 'ok   85b the exact scoreline is a separate, smaller list';

  -- Nobody calling it is the normal case for a real shock, and must not make
  -- the row disappear — an upset with no callers is the most interesting kind.
  delete from predictions where match_id = (select id from matches where external_id='ups_x');
  select * into r from gameweek_upsets where league_id = lg and gameweek = 12;
  assert found and r.callers = '{}',
    '85c FAILED: an upset nobody predicted vanished instead of showing an empty list';
  raise notice 'ok   85c an upset nobody called still appears, with nobody credited';

  raise notice '== 85. credit goes to the outcome, and silence is a valid answer';
end $$;
rollback;

-- ---------------------------------------------------------------- 86. what is excluded
begin;
delete from matches where gameweek = 12;
do $$
declare lg bigint; n integer;
begin
  select id into lg from leagues where 12 between first_gw and last_gw;

  -- Unpriced matches cannot be judged. Including them with a null price would
  -- either crash the division or silently rank them first.
  insert into matches (league_id, external_id, gameweek, home, away, kickoff,
                       home_score, away_score, status) values
    (lg,'ups_np',12,'Hull','Ipswich', now() - interval '1 day', 4,0,'finished');
  select count(*) into n from gameweek_upsets where league_id = lg and gameweek = 12;
  assert n = 0, '86a FAILED: a match with no stored odds was ranked as an upset';
  raise notice 'ok   86a a match that was never priced is not judged';

  -- An in-play match has no final result yet.
  insert into matches (league_id, external_id, gameweek, home, away, kickoff,
                       home_score, away_score, status, odds_home, odds_draw, odds_away)
  values (lg,'ups_live',12,'Leeds','Wolves', now() - interval '30 minutes',
          1,0,'live', 9.00, 4.00, 1.40);
  select count(*) into n from gameweek_upsets where league_id = lg and gameweek = 12;
  assert n = 0, '86b FAILED: a match still being played was declared an upset';
  raise notice 'ok   86b a match in progress is not an upset yet';

  raise notice '== 86. only finished, priced matches count';
end $$;
rollback;

-- ------------------------------------------- 87. the favourite winning is not a shock
--
-- The bug this section exists for: GW2 showed "Biggest shock so far — Crystal
-- Palace 1-4 Man City, 58.5%". City were the favourites and City won. The view
-- ranked by lowest chance without ever asking whether that chance was low, so
-- in a gameweek with few finished, priced matches the ranking had nothing to
-- choose between and promoted a routine favourite's win.
begin;
delete from matches where gameweek = 12;
do $$
declare lg bigint; r record; n int;
begin
  select id into lg from leagues where 12 between first_gw and last_gw;

  -- Exactly the shape of the live bug: one finished priced match in the week,
  -- and the favourite won it. 1/1.55 over the overround is about 58%.
  insert into matches (league_id, external_id, gameweek, home, away, kickoff,
                       home_score, away_score, status,
                       odds_home, odds_draw, odds_away) values
    (lg,'fav_a',12,'Crystal Palace','Man City', now() - interval '2 days',
     1,4,'finished', 6.50, 4.30, 1.55);

  select count(*) into n from gameweek_upsets where league_id = lg and gameweek = 12;
  assert n = 0,
    '87a FAILED: the market favourite winning was reported as the biggest shock';
  raise notice 'ok   87a a favourite winning is not an upset, even when it is the only match';

  -- A whole gameweek of favourites holding serve produces no card at all,
  -- rather than crowning the least boring of them.
  insert into matches (league_id, external_id, gameweek, home, away, kickoff,
                       home_score, away_score, status,
                       odds_home, odds_draw, odds_away) values
    (lg,'fav_b',12,'Arsenal','Burnley', now() - interval '2 days',
     3,0,'finished', 1.20, 7.00, 15.00),
    (lg,'fav_c',12,'Liverpool','Leeds', now() - interval '2 days',
     2,0,'finished', 1.40, 5.00,  8.00);
  select count(*) into n from gameweek_upsets where league_id = lg and gameweek = 12;
  assert n = 0, '87b FAILED: a gameweek where every favourite won still produced an upset';
  raise notice 'ok   87b a week of favourites holding serve shows nothing at all';

  -- Add one genuine turn-up and the card comes back, on that match.
  insert into matches (league_id, external_id, gameweek, home, away, kickoff,
                       home_score, away_score, status,
                       odds_home, odds_draw, odds_away) values
    (lg,'fav_d',12,'Everton','Man City', now() - interval '2 days',
     2,1,'finished', 6.50, 4.30, 1.55);
  select * into r from gameweek_upsets where league_id = lg and gameweek = 12;
  assert found, '87c FAILED: a real underdog win produced no upset';
  assert r.match_id = (select id from matches where external_id = 'fav_d'),
    format('87c FAILED: picked %s v %s', r.home, r.away);
  assert r.chance_pc < 50,
    format('87c FAILED: an upset came back at %s%%, which is not an upset', r.chance_pc);
  raise notice 'ok   87c the underdog result is found once one exists, at %', r.chance_pc;

  -- A joint favourite is still a favourite. Two outcomes at the same shortest
  -- price means the market had no single call, so neither counts as beating it.
  delete from matches where gameweek = 12;
  insert into matches (league_id, external_id, gameweek, home, away, kickoff,
                       home_score, away_score, status,
                       odds_home, odds_draw, odds_away) values
    (lg,'fav_e',12,'Brentford','Brighton', now() - interval '2 days',
     0,1,'finished', 2.50, 3.60, 2.50);
  select count(*) into n from gameweek_upsets where league_id = lg and gameweek = 12;
  assert n = 0, '87d FAILED: a joint-favourite result was called an upset';
  raise notice 'ok   87d sharing the shortest price is not beating the market';

  raise notice '== 87. an upset has to beat the market favourite, not just rank lowest';
end $$;
rollback;

\echo ''
\echo '  SUITE 25 PASSED'
