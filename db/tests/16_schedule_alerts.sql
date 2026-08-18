-- Test suite 16: the admin is told when a fixture moves.
\set ON_ERROR_STOP on
set client_min_messages = notice;

select claim_announcements();   -- drain what earlier suites left pending

-- ---------------------------------------------------------------- 51. detection
do $$
declare m bigint; res jsonb; n int;
begin
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (1,'al_move',4,'Arsenal','Spurs', now() + interval '10 days','scheduled');
  select id into m from matches where external_id='al_move';

  -- 51a. jitter is not news. Five minutes must not wake anybody.
  res := sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','al_move','gameweek',4,'home','Arsenal','away','Spurs',
    'kickoff',(now() + interval '10 days' + interval '5 minutes')::text,'status','TIMED')));
  assert (res->>'rescheduled')::int = 0,
    format('51a FAILED: a 5-minute drift was logged as a reschedule (%s)', res->>'rescheduled');
  raise notice 'ok   51a a 5-minute drift -> not reported (feed jitter, not a move)';

  -- 51b. a real move is
  res := sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','al_move','gameweek',4,'home','Arsenal','away','Spurs',
    'kickoff',(now() + interval '12 days')::text,'status','TIMED')));
  assert (res->>'rescheduled')::int = 1,
    format('51b FAILED: a 2-day move reported %s changes', res->>'rescheduled');
  raise notice 'ok   51b a 2-day move -> logged';

  select count(*) into n from match_changes where match_id = m and announced_at is null;
  assert n = 1, format('51b FAILED: %s unannounced rows, expected 1', n);
  raise notice 'ok   51b queued for the bot, unannounced';

  raise notice '== 51. real moves are logged, feed jitter is not';
end $$;

-- ---------------------------------------------------------------- 52. what is NOT reported
do $$
declare res jsonb;
begin
  -- A finished match being corrected is not a schedule change.
  insert into matches (league_id, external_id, gameweek, home, away, kickoff,
                       home_score, away_score, status)
  values (1,'al_done',4,'Leeds','Wolves', now() - interval '4 days',1,1,'finished');
  res := sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','al_done','gameweek',4,'home','Leeds','away','Wolves',
    'kickoff',(now() - interval '1 day')::text,
    'home_score',2,'away_score',1,'status','FINISHED')));
  assert (res->>'rescheduled')::int = 0,
    '52a FAILED: correcting a played match was announced as a fixture move';
  raise notice 'ok   52a a finished match being corrected -> not announced';

  -- A brand-new fixture on first load is not a move either.
  res := sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','al_new','gameweek',4,'home','Brighton','away','Palace',
    'kickoff',(now() + interval '11 days')::text,'status','TIMED')));
  assert (res->>'rescheduled')::int = 0,
    '52b FAILED: a first-time insert was announced as a move — the initial 380-fixture sync would have sent 380 messages';
  raise notice 'ok   52b a newly inserted fixture -> not announced';

  raise notice '== 52. no false alarms: corrections and first loads stay quiet';
end $$;

-- ---------------------------------------------------------------- 53. the announcement
do $$
declare claim jsonb; s jsonb; m bigint;
begin
  claim := claim_announcements();
  assert jsonb_array_length(claim->'schedule') >= 1,
    '53a FAILED: the move was not handed to the bot';
  select p into s from jsonb_array_elements(claim->'schedule') p
   where p->>'match' = 'Arsenal v Spurs';
  assert s is not null, '53a FAILED: the moved fixture is not in the claim';
  assert (s->>'gameweek_changed')::boolean = false,
    '53a FAILED: a same-gameweek reschedule was reported as a gameweek change';
  raise notice 'ok   53a claimed with old and new kickoff, flagged as same-gameweek';

  -- exactly-once, same as every other announcement
  claim := claim_announcements();
  assert (select count(*) from jsonb_array_elements(coalesce(claim->'schedule','[]'::jsonb)) p
           where p->>'match' = 'Arsenal v Spurs') = 0,
    '53b FAILED: the same move would be announced twice';
  raise notice 'ok   53b second caller -> nothing, no duplicate alert';

  raise notice '== 53. schedule alerts claim once, like signups and payments';
end $$;

-- ---------------------------------------------------------------- 54. gameweek change
do $$
declare m bigint; claim jsonb; s jsonb;
begin
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (1,'al_gw',4,'Everton','Burnley', now() + interval '9 days','scheduled');
  select id into m from matches where external_id='al_gw';
  insert into predictions (match_id, player_id, home_score, away_score)
  values (m,'11111111-1111-1111-1111-111111111111',1,0);

  perform sync_matches(jsonb_build_array(jsonb_build_object(
    'external_id','al_gw','gameweek',7,'home','Everton','away','Burnley',
    'kickoff',(now() + interval '40 days')::text,'status','TIMED')));

  claim := claim_announcements();
  select p into s from jsonb_array_elements(claim->'schedule') p
   where p->>'match' = 'Everton v Burnley';
  assert s is not null, '54 FAILED: a gameweek change was not announced';
  assert (s->>'gameweek_changed')::boolean = true,
    '54 FAILED: not flagged as a gameweek change, so the message would not mention cleared picks';
  assert (s->>'old_gameweek')::int = 4 and (s->>'new_gameweek')::int = 7,
    format('54 FAILED: reported GW%s -> GW%s', s->>'old_gameweek', s->>'new_gameweek');
  raise notice 'ok   54 gameweek change announced as GW4 -> GW7, flagged for the cleared-picks line';
  raise notice '== 54. the alert distinguishes "same week, new time" from "different week"';
end $$;

\echo ''
\echo '  SUITE 16 PASSED'
