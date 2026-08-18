-- Test suite 21: a kickoff being announced is not a fixture being moved.
\set ON_ERROR_STOP on
set client_min_messages = notice;

select claim_announcements();   -- drain anything earlier suites left pending

-- ---------------------------------------------------------------- 70. the placeholder
do $$
begin
  assert kickoff_unconfirmed(((current_date + 40)::timestamp at time zone 'UTC')),
    '70a FAILED: midnight UTC was not recognised as a placeholder';
  assert not kickoff_unconfirmed(((current_date + 40)::timestamp at time zone 'UTC') + interval '19 hours 30 minutes'),
    '70a FAILED: a 19:30 UTC kickoff was treated as a placeholder';
  -- Midnight in Kolkata is 18:30 UTC the day before — a perfectly ordinary
  -- Saturday evening kickoff. Testing the wrong timezone would silence a real
  -- move for every match in the 18:30 UTC slot.
  assert not kickoff_unconfirmed(((current_date + 40)::timestamp at time zone 'Asia/Kolkata')),
    '70a FAILED: midnight IST was treated as a placeholder';
  assert not kickoff_unconfirmed(null), '70a FAILED: null was treated as a placeholder';
  raise notice 'ok   70a only midnight UTC counts as "time not announced yet"';
end $$;

-- ---------------------------------------------------------------- 71. silence
do $$
declare res jsonb; base timestamptz; n integer;
begin
  base := (current_date + 40)::timestamp at time zone 'UTC';   -- 00:00:00Z

  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (1,'kc_conf',5,'Man City','Brighton', base, 'scheduled');

  -- 71a. THE case from the group chat: a placeholder replaced by the real time,
  -- fifteen hours later, same gameweek. Ten of these arrived at once.
  res := sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','kc_conf','gameweek',5,'home','Man City','away','Brighton',
    'kickoff',(base + interval '15 hours')::text,'status','TIMED')));
  assert (res->>'rescheduled')::int = 0,
    format('71a FAILED: a kickoff confirmation was reported as %s move(s)', res->>'rescheduled');
  select count(*) into n from match_changes
   where match_id = (select id from matches where external_id='kc_conf');
  assert n = 0, '71a FAILED: a confirmation was queued for the bot';
  raise notice 'ok   71a placeholder -> real time, same gameweek: silence';

  -- 71b. and the time was still stored. Silence must not mean ignored — the
  -- lock is an hour before kickoff, so a stale time locks the match at the
  -- wrong moment.
  assert (select kickoff from matches where external_id='kc_conf') = base + interval '15 hours',
    '71b FAILED: the confirmed kickoff was not written';
  raise notice 'ok   71b the confirmed time is still saved';

  -- 71c. a second confirmation, now from a real time to another real time, is
  -- a genuine move and must come through. This is the regression guard: the
  -- easy over-fix silences every move on a fixture that started as a placeholder.
  res := sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','kc_conf','gameweek',5,'home','Man City','away','Brighton',
    'kickoff',(base + interval '2 days 15 hours')::text,'status','TIMED')));
  assert (res->>'rescheduled')::int = 1,
    format('71c FAILED: a real move after a confirmation reported %s', res->>'rescheduled');
  raise notice 'ok   71c a later, real move is still announced';

  raise notice '== 71. confirmations are silent, moves are not';
end $$;

-- ---------------------------------------------------------------- 72. the exception
do $$
declare res jsonb; base timestamptz; n integer;
begin
  base := (current_date + 45)::timestamp at time zone 'UTC';

  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (1,'kc_gw',5,'Leeds','Fulham', base, 'scheduled');
  insert into predictions (match_id, player_id, home_score, away_score)
  select id, '11111111-1111-1111-1111-111111111111', 1, 1
    from matches where external_id = 'kc_gw';

  -- A placeholder becoming a real time in a DIFFERENT gameweek is not a
  -- confirmation. It clears everybody's picks, so silence here would be the
  -- worst outcome of all: picks vanish and nobody is told.
  res := sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','kc_gw','gameweek',7,'home','Leeds','away','Fulham',
    'kickoff',(base + interval '20 days 19 hours')::text,'status','TIMED')));
  assert (res->>'rescheduled')::int = 1,
    format('72a FAILED: a gameweek change from a placeholder was silenced (%s)', res->>'rescheduled');
  assert (res->>'picks_cleared')::int = 1,
    format('72a FAILED: %s picks cleared, expected 1', res->>'picks_cleared');
  raise notice 'ok   72a a gameweek change is announced even from a placeholder';

  select count(*) into n from match_changes
   where match_id = (select id from matches where external_id='kc_gw')
     and announced_at is null;
  assert n = 1, '72a FAILED: the gameweek change was not queued for the bot';
  raise notice 'ok   72a and it is queued, because picks were cleared';

  raise notice '== 72. the one case that still speaks up';
end $$;

-- ---------------------------------------------------------------- 73. out of step
--
-- Rolled back at the end. "Out of step with the rest of the gameweek" is only
-- meaningful against a known set of fixtures, and earlier suites leave matches
-- of their own scattered through the calendar — so this one clears the gameweek
-- first and puts everything back afterwards.
begin;
delete from matches where gameweek = 6;
do $$
declare res jsonb; claim jsonb; base timestamptz; row_ jsonb; lg bigint;
begin
  perform claim_announcements();   -- clear the queue from suite 72

  base := (current_date + 60)::timestamp at time zone 'UTC';

  -- A normal round: four matches across a weekend, all real times.
  -- The league is looked up rather than assumed. Gameweek 6 does not belong to
  -- league 1 — writing the id by hand puts these fixtures in one league while
  -- sync_matches files the moved one in another, and then "the rest of the
  -- gameweek" is an empty set.
  select id into lg from leagues where 6 between first_gw and last_gw;

  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status) values
    (lg,'ol_a',6,'Arsenal','Everton',   base + interval '14 hours', 'scheduled'),
    (lg,'ol_b',6,'Chelsea','Burnley',   base + interval '1 day 14 hours','scheduled'),
    (lg,'ol_c',6,'Villa','Wolves',      base + interval '1 day 16 hours','scheduled'),
    (lg,'ol_d',6,'Spurs','Palace',      base + interval '14 hours', 'scheduled');

  -- Monday night, two days after the rest. Ordinary — must NOT be flagged.
  res := sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','ol_d','gameweek',6,'home','Spurs','away','Palace',
    'kickoff',(base + interval '2 days 20 hours')::text,'status','TIMED')));
  assert (res->>'rescheduled')::int = 1, '73a FAILED: the Monday move was not logged at all';
  claim := claim_announcements();
  row_ := claim->'schedule'->0;
  assert (row_->>'outlier')::boolean is false,
    format('73a FAILED: a Monday night game was flagged as out of place (%s)', row_->>'outlier');
  raise notice 'ok   73a a Monday night fixture is not "out of place"';

  -- Ten days later is a different matter, and is what the admin actually wants
  -- to be told about.
  res := sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','ol_c','gameweek',6,'home','Villa','away','Wolves',
    'kickoff',(base + interval '11 days 19 hours')::text,'status','TIMED')));
  claim := claim_announcements();
  row_ := claim->'schedule'->0;
  assert (row_->>'outlier')::boolean is true,
    format('73b FAILED: a fixture eleven days adrift was not flagged (%s)', row_->>'outlier');
  raise notice 'ok   73b a fixture well outside its round is flagged';

  raise notice '== 73. the alert says whether the date is actually odd';
end $$;
rollback;

delete from predictions where match_id in
  (select id from matches where external_id in ('kc_conf','kc_gw'));
delete from matches where external_id in ('kc_conf','kc_gw');
select claim_announcements();

\echo ''
\echo '  SUITE 21 PASSED'
