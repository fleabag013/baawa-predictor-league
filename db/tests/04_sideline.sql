-- Test suite 4: the Sideline feed and pick-sheet publication.
\set ON_ERROR_STOP on
set client_min_messages = notice;

insert into auth.users (id, email, raw_user_meta_data) values
  ('eeeeeeee-0000-0000-0000-00000000000a','s1@x','{"username":"nour"}'),
  ('eeeeeeee-0000-0000-0000-00000000000b','s2@x','{"username":"omar"}'),
  ('eeeeeeee-0000-0000-0000-00000000000c','s3@x','{"username":"zaid"}');

update leagues set entry_fee = 500 where sequence = 1;
insert into league_entries (league_id, player_id, paid)
select 1, id, true from players where username in ('nour','omar','zaid');

-- Drain anything the earlier suites left pending, so this suite's assertions are
-- about its own match rather than the accumulated backlog.
select publish_locked_picks();

-- One locked match, one still open.
insert into matches (league_id, external_id, gameweek, home, away, kickoff, status) values
  (1,'sl_locked',20,'Arsenal','Chelsea', now() + interval '30 minutes','scheduled'),
  (1,'sl_open',  20,'Spurs','Fulham',    now() + interval '8 hours',   'scheduled');

do $$
declare m_locked bigint; m_open bigint;
begin
  select id into m_locked from matches where external_id='sl_locked';
  select id into m_open   from matches where external_id='sl_open';
  -- nour picks with a joker, omar picks plain, zaid does not pick at all
  insert into predictions (match_id, player_id, home_score, away_score)
  select m_locked, id, 2, 1 from players where username='nour';
  insert into predictions (match_id, player_id, home_score, away_score)
  select m_locked, id, 0, 0 from players where username='omar';
  insert into predictions (match_id, player_id, home_score, away_score)
  select m_locked, id, 1, 1 from players where username='nour'
  on conflict (match_id, player_id) do nothing;
  insert into chips (league_id, player_id, gameweek, kind, match_id)
  select 1, id, 20, 'joker', m_locked from players where username='nour';
  insert into predictions (match_id, player_id, home_score, away_score)
  select m_open, id, 3, 3 from players where username='nour';
end $$;

-- ---------------------------------------------------------------- 11. pick sheets
do $$
declare n int; sheet jsonb; row_zaid jsonb; row_nour jsonb; m_locked bigint;
begin
  select id into m_locked from matches where external_id='sl_locked';
  n := publish_locked_picks();
  assert n = 1, format('11a FAILED: posted %s sheets, expected 1', n);
  raise notice 'ok   11a locked match -> one pick sheet posted';

  select count(*) into n from sideline_messages sm
    join matches m on m.id = sm.match_id where m.external_id='sl_open';
  assert n = 0, '11b FAILED: an unlocked match had its picks posted';
  raise notice 'ok   11b unlocked match -> nothing posted';

  -- idempotent: a second run must not double-post
  n := publish_locked_picks();
  assert n = 0, format('11c FAILED: second run posted %s more sheets', n);
  select count(*) into n from sideline_messages where kind='picks' and match_id = m_locked;
  assert n = 1, format('11c FAILED: %s pick sheets for this match, expected 1', n);
  raise notice 'ok   11c re-run -> no double post';

  select payload into sheet from sideline_messages where kind='picks' and match_id = m_locked;
  -- Every PAID entrant of the league appears, so the count depends on what
  -- earlier suites left behind. Assert the intent: this suite's three players
  -- are all on the sheet, including the one who never picked.
  assert (select count(*) from jsonb_array_elements(sheet->'picks') p
           where p->>'username' in ('nour','omar','zaid')) = 3,
    format('11d FAILED: this suite''s three players are not all on the sheet (%s rows total)',
           jsonb_array_length(sheet->'picks'));

  select p into row_zaid from jsonb_array_elements(sheet->'picks') p
   where p->>'username' = 'zaid';
  assert row_zaid->>'home' is null,
    '11d FAILED: a non-picker should appear with a null score, shown as a dash';
  raise notice 'ok   11d every paid entrant listed, non-pickers included';

  select p into row_nour from jsonb_array_elements(sheet->'picks') p
   where p->>'username' = 'nour';
  assert row_nour->>'chip' = 'joker',
    format('11e FAILED: joker not carried into the sheet, got %s', row_nour->>'chip');
  assert (row_nour->>'home') = '2' and (row_nour->>'away') = '1',
    '11e FAILED: scoreline wrong in the sheet';
  raise notice 'ok   11e joker marked and scoreline carried';

  -- alphabetical, as the World Cup sheet was. Checked as a property so it holds
  -- however many entrants the league happens to have.
  assert (select bool_and(a <= b) from (
            select p->>'username' as a,
                   lead(p->>'username') over (order by ord) as b
              from jsonb_array_elements(sheet->'picks') with ordinality t(p, ord)
          ) q where b is not null),
    '11f FAILED: sheet not sorted by username';
  raise notice 'ok   11f sorted by username';

  raise notice '== 11. pick sheets: structured, complete, sorted, posted exactly once';
end $$;

-- ---------------------------------------------------------------- 12. feed writes
do $$
declare caught boolean; n int; other uuid;
begin
  select id into other from players where username='omar';

  set local role authenticated;
  perform set_config('request.jwt.claim.sub','eeeeeeee-0000-0000-0000-00000000000a', true);

  -- 12a. ordinary message
  insert into sideline_messages (kind, author_id, body) values ('chat', auth.uid(), 'lets go');
  raise notice 'ok   12a own chat message -> accepted';

  -- 12b. server-side rate limit (World Cup enforced this in React only)
  caught := false;
  begin
    insert into sideline_messages (kind, author_id, body) values ('chat', auth.uid(), 'spam');
  exception when others then caught := true; end;
  assert caught, '12b FAILED: rate limit not enforced server side';
  raise notice 'ok   12b second message within 3s -> rejected';

  -- 12c. posting as somebody else
  caught := false;
  begin
    insert into sideline_messages (kind, author_id, body) values ('chat', other, 'not me');
  exception when others then caught := true; end;
  assert caught, '12c FAILED: posted as another player';
  raise notice 'ok   12c posting as another player -> rejected';

  -- 12d. faking a system pick sheet
  caught := false;
  begin
    insert into sideline_messages (kind, author_id, body) values ('picks', auth.uid(), 'fake sheet');
  exception when others then caught := true; end;
  assert caught, '12d FAILED: a player forged a system pick sheet';
  raise notice 'ok   12d forging a system post -> rejected';

  -- 12e. editing someone else's message
  reset role;
  insert into sideline_messages (kind, author_id, body) values ('chat', other, 'omar here');
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','eeeeeeee-0000-0000-0000-00000000000a', true);
  update sideline_messages set body = 'hacked' where author_id = other;
  get diagnostics n = row_count;
  assert n = 0, '12e FAILED: edited another player''s message';
  raise notice 'ok   12e editing another player''s message -> blocked';

  reset role;

  -- 12f. shape constraint: a chat message with no author is not a chat message
  caught := false;
  begin
    insert into sideline_messages (kind, body) values ('chat', 'anonymous');
  exception when check_violation then caught := true; end;
  assert caught, '12f FAILED: authorless chat message accepted';
  raise notice 'ok   12f authorless chat message -> rejected by shape constraint';

  raise notice '== 12. feed: rate limited, impersonation-proof, system posts server-only';
end $$;

\echo ''
\echo '  SUITE 4 PASSED'
