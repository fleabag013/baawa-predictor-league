-- Test suite 18: bookmaker odds land on the right fixtures, and only cost a
-- credit when they should.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- ---------------------------------------------------------------- 59. matching
do $$
declare m_soon bigint; m_far bigint; m_done bigint; res jsonb;
        h numeric; d numeric; a numeric; bk integer;
begin
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (1,'od_soon',5,'Arsenal FC','Tottenham Hotspur FC', now() + interval '3 days','scheduled')
  returning id into m_soon;

  -- 59a. the odds feed writes club names its own way. This is exactly why
  -- team_aliases exists, and the whole point of reusing it here.
  res := sync_odds(jsonb_build_array(jsonb_build_object(
    'home','Arsenal', 'away','Spurs',
    'kickoff',(now() + interval '3 days')::text,
    'home_price',1.80,'draw_price',3.75,'away_price',4.20,'books',9)));

  assert (res->>'updated')::int = 1,
    format('59a FAILED: "Arsenal"/"Spurs" matched %s fixtures, expected 1', res->>'updated');
  assert (res->>'unmatched')::int = 0,
    '59a FAILED: a matched fixture was also counted as unmatched';
  raise notice 'ok   59a feed names ("Spurs") match stored names ("Tottenham Hotspur FC")';

  select odds_home, odds_draw, odds_away, odds_books into h, d, a, bk
    from matches where id = m_soon;
  assert h = 1.80 and d = 3.75 and a = 4.20,
    format('59a FAILED: prices stored as %s/%s/%s', h, d, a);
  assert bk = 9, format('59a FAILED: book count stored as %s', bk);
  raise notice 'ok   59a all three prices and the book count are stored';

  -- 59b. a club nobody knows about must be counted, not swallowed. An unmatched
  -- count above zero is the only signal that team_aliases needs a row.
  res := sync_odds(jsonb_build_array(jsonb_build_object(
    'home','Real Madrid','away','Barcelona',
    'kickoff',(now() + interval '3 days')::text,
    'home_price',2.00,'draw_price',3.50,'away_price',3.60,'books',5)));
  assert (res->>'updated')::int = 0 and (res->>'unmatched')::int = 1,
    format('59b FAILED: unknown clubs gave updated=%s unmatched=%s',
           res->>'updated', res->>'unmatched');
  raise notice 'ok   59b an unrecognised club is reported, not silently dropped';

  -- 59c. right clubs, wrong month. Two sides meet twice a season, so the date
  -- window is the only thing stopping the away leg's price landing on the home one.
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (1,'od_far',30,'Arsenal FC','Tottenham Hotspur FC', now() + interval '120 days','scheduled')
  returning id into m_far;

  res := sync_odds(jsonb_build_array(jsonb_build_object(
    'home','Arsenal','away','Spurs',
    'kickoff',(now() + interval '3 days' + interval '90 minutes')::text,
    'home_price',1.90,'draw_price',3.60,'away_price',4.00,'books',7)));
  assert (res->>'updated')::int = 1, '59c FAILED: a 90-minute discrepancy broke the match';
  assert (select odds_home from matches where id = m_far) is null,
    '59c FAILED: the reverse fixture four months away was priced from this feed row';
  raise notice 'ok   59c the ±3-day window keeps the two meetings apart';

  raise notice '== 59. prices land on the fixture they belong to';
end $$;

-- ---------------------------------------------------------------- 60. what is refused
do $$
declare m_live bigint; m_done bigint; res jsonb; before numeric;
begin
  -- 60a. in-play. Once it has kicked off the feed is pricing the scoreline, and
  -- a fixture list reading "Arsenal 96%" at 80 minutes is reporting the score,
  -- not a forecast.
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (1,'od_live',5,'Everton','Fulham', now() - interval '30 minutes','live')
  returning id into m_live;

  res := sync_odds(jsonb_build_array(jsonb_build_object(
    'home','Everton','away','Fulham',
    'kickoff',(now() - interval '30 minutes')::text,
    'home_price',1.20,'draw_price',6.00,'away_price',12.00,'books',8)));
  assert (select odds_home from matches where id = m_live) is null,
    '60a FAILED: an in-play price was written onto a match already under way';
  raise notice 'ok   60a a match in progress is not priced';

  -- 60b. finished, likewise.
  insert into matches (league_id, external_id, gameweek, home, away, kickoff,
                       home_score, away_score, status)
  values (1,'od_done',4,'Burnley','Brentford', now() - interval '2 days',1,1,'finished')
  returning id into m_done;

  res := sync_odds(jsonb_build_array(jsonb_build_object(
    'home','Burnley','away','Brentford',
    'kickoff',(now() - interval '2 days')::text,
    'home_price',2.50,'draw_price',3.30,'away_price',2.80,'books',8)));
  assert (select odds_home from matches where id = m_done) is null,
    '60b FAILED: a played match was given odds';
  raise notice 'ok   60b a finished match is not priced';

  -- 60c. a price of 1.00 or less is not a price. Letting one through would put
  -- a divide-by-zero-shaped number in front of the implied-percentage maths.
  select odds_home into before from matches where external_id = 'od_soon';
  res := sync_odds(jsonb_build_array(jsonb_build_object(
    'home','Arsenal','away','Spurs',
    'kickoff',(now() + interval '3 days')::text,
    'home_price',1.00,'draw_price',3.75,'away_price',4.20,'books',9)));
  assert (res->>'priced')::int = 0,
    format('60c FAILED: a 1.00 price was treated as usable (%s)', res->>'priced');
  assert (select odds_home from matches where external_id='od_soon') = before,
    format('60c FAILED: a nonsense row overwrote a good price (%s -> %s)',
           before, (select odds_home from matches where external_id='od_soon'));
  raise notice 'ok   60c an impossible price is rejected and the good one survives';

  -- 60d. and the table refuses a half-filled set outright, whatever writes it.
  begin
    update matches set odds_home = 2.0, odds_draw = null, odds_away = null
     where external_id = 'od_soon';
    raise exception '60d FAILED: two of three prices were accepted';
  exception when check_violation then
    raise notice 'ok   60d the table refuses a partially priced fixture';
  end;

  raise notice '== 60. in-play, played and impossible prices are all refused';
end $$;

-- ---------------------------------------------------------------- 61. the credit budget
--
-- Wrapped in a transaction that is thrown away. Proving the quiet-stretch
-- branch means guaranteeing no fixture kicks off in the next eight hours, and
-- the only honest way to do that is to clear them — which would leave every
-- later suite running against a fixture list this one emptied.
begin;
do $$
declare due boolean;
begin
  -- 61a. nothing asked for yet: ask now. This is the "populate once" case.
  update settings set odds_refreshed_at = null;
  assert odds_due() is true, '61a FAILED: a never-refreshed league did not ask for odds';
  raise notice 'ok   61a never fetched -> fetch now';

  -- 61b. the failure that costs money. Bookmakers post prices a fortnight out,
  -- so in August a perfectly good fetch matches nothing. If "due" were read off
  -- matches.odds_updated_at it would still be null here, every tick, and a
  -- 500-credit month would be gone in four days.
  update matches set odds_home = null, odds_draw = null, odds_away = null,
                     odds_updated_at = null;
  perform mark_odds_refreshed();
  assert odds_due() is false,
    '61b FAILED: a fetch that matched no fixtures counts as never having run — this drains the monthly allowance';
  raise notice 'ok   61b a fetch that priced nothing still counts as a fetch';

  -- 61c. quiet stretch: twice a day is plenty for a number nobody is acting on.
  delete from matches where kickoff between now() and now() + interval '8 hours';
  update settings set odds_refreshed_at = now() - interval '6 hours';
  assert odds_due() is false, '61c FAILED: refreshed 6h ago with no kickoff near, asked again';
  update settings set odds_refreshed_at = now() - interval '13 hours';
  assert odds_due() is true, '61c FAILED: 13h old prices were not refreshed';
  raise notice 'ok   61c away from kickoff -> twelve-hourly';

  -- 61d. a kickoff four hours away does not by itself call (0038). The
  -- refresh is tied to each kickoff's T-2h mark, not to "matchday".
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (1,'od_kick',5,'Chelsea','Newcastle', now() + interval '4 hours','scheduled');
  update settings set odds_refreshed_at = now() - interval '3 hours';
  assert odds_due() is false, '61d FAILED: called four hours out, before the T-2h mark';
  raise notice 'ok   61d kickoff in 4h -> waits for the T-2h mark';

  -- 61e. inside two hours of kickoff, with the last fetch from before T-2h:
  -- call, so the price is at most an hour old when picks lock at T-60.
  update matches set kickoff = now() + interval '100 minutes' where external_id = 'od_kick';
  update settings set odds_refreshed_at = now() - interval '30 minutes';
  assert odds_due() is true, '61e FAILED: no refresh at T-2h';
  raise notice 'ok   61e kickoff in 100 min, last fetch before T-2h -> call';

  -- 61f. and only once per kickoff: fetched after T-2h, do not call again.
  update settings set odds_refreshed_at = now() - interval '10 minutes';
  assert odds_due() is false, '61f FAILED: called twice for the same kickoff';
  raise notice 'ok   61f already fetched after T-2h -> not again';

  -- 61g. a finished match inside the window does not trigger anything.
  delete from matches where external_id = 'od_kick';
  insert into matches (league_id, external_id, gameweek, home, away, kickoff,
                       home_score, away_score, status)
  values (1,'od_soonfin',5,'Chelsea','Newcastle', now() + interval '90 minutes',2,0,'finished');
  update settings set odds_refreshed_at = now() - interval '3 hours';
  assert odds_due() is false,
    '61g FAILED: a finished match inside two hours triggered a refresh';
  raise notice 'ok   61g a played match near kickoff does not call';

  raise notice '== 61. the refresh cadence stays inside the free allowance';
end $$;
rollback;

-- ---------------------------------------------------------------- 62. reach
do $$
begin
  -- Players read the columns; nothing in the browser writes them.
  assert has_table_privilege('authenticated','matches','select'),
    '62a FAILED: players cannot read fixtures at all';
  assert not has_function_privilege('authenticated','sync_odds(jsonb)','execute'),
    '62b FAILED: a player can write bookmaker prices onto fixtures';
  assert not has_function_privilege('authenticated','mark_odds_refreshed()','execute'),
    '62c FAILED: a player can stamp the odds clock and stall every refresh';
  assert not has_function_privilege('anon','sync_odds(jsonb)','execute'),
    '62d FAILED: a signed-out visitor can write prices';
  raise notice 'ok   62  odds are readable by players and writable only by the server';
  raise notice '== 62. the browser cannot touch the odds';
end $$;

-- housekeeping: leave the fixtures table as suite 18 found it
delete from matches where external_id in
  ('od_soon','od_far','od_live','od_done','od_soonfin');
update settings set odds_refreshed_at = null;

\echo ''
\echo '  SUITE 18 PASSED'
