-- Test suite 12: the announcement claim.
--
-- The property that matters is exactly-once. Everything else about Telegram is
-- network I/O that cannot be tested here, but "does a signup get announced
-- twice when the browser and the cron both fire" is pure database behaviour and
-- is precisely the thing that would embarrass the admin in a group chat.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- Drain whatever the earlier suites created, so this suite's assertions are
-- about its own players rather than the accumulated backlog.
select claim_announcements();

-- ---------------------------------------------------------------- 33. signups
do $$
declare claim jsonb; n int;
begin
  -- 33a. nothing pending -> empty arrays, not null
  claim := claim_announcements();
  assert jsonb_array_length(claim->'signups') = 0,
    format('33a FAILED: expected no signups, got %s', claim->'signups');
  assert jsonb_array_length(claim->'payments') = 0,
    '33a FAILED: expected no payments';
  raise notice 'ok   33a nothing pending -> empty arrays, caller can return early';

  -- 33b. a new player is claimed exactly once
  insert into auth.users (id, email, raw_user_meta_data) values
    ('dddddddd-0000-0000-0000-00000000000f','ann1@x','{"username":"newbie","full_name":"New Bie"}');

  claim := claim_announcements();
  assert jsonb_array_length(claim->'signups') = 1,
    format('33b FAILED: expected 1 signup, got %s', jsonb_array_length(claim->'signups'));
  assert claim->'signups'->0->>'username' = 'newbie',
    '33b FAILED: wrong username in the claim';
  raise notice 'ok   33b new player -> claimed once, with username';

  -- 33c. THE test. A second call — the cron racing the browser — must return
  --      nothing. This is what stops the chat getting two "newbie signed up".
  claim := claim_announcements();
  assert jsonb_array_length(claim->'signups') = 0,
    format('33c FAILED: the same signup was claimed twice — the chat gets a duplicate');
  raise notice 'ok   33c second caller -> nothing, no duplicate announcement';

  -- 33d. the player count is taken AFTER the claim, so a new arrival is counted
  select count(*) into n from players;
  insert into auth.users (id, email, raw_user_meta_data) values
    ('dddddddd-0000-0000-0000-000000000010','ann2@x','{"username":"secondone"}');
  claim := claim_announcements();
  assert (claim->>'total_players')::int = n + 1,
    format('33d FAILED: total_players %s, expected %s', claim->>'total_players', n + 1);
  raise notice 'ok   33d total_players includes the player being announced';

  -- 33e. a player with no full name still announces cleanly
  assert claim->'signups'->0->>'full_name' is null,
    '33e FAILED: expected a null full_name, not an empty string';
  raise notice 'ok   33e missing full name -> null, message drops the bracket';

  raise notice '== 33. signups: claimed exactly once, counted after the claim';
end $$;

-- ---------------------------------------------------------------- 34. payments
do $$
declare claim jsonb; lid bigint; pid uuid; pot int; prize int;
begin
  select id into lid from leagues order by sequence limit 1;
  select id into pid from players where username = 'newbie';

  update leagues set entry_fee = 500 where id = lid;

  -- 34a. an UNPAID entry announces nothing. Joining is not paying.
  insert into league_entries (league_id, player_id, paid) values (lid, pid, false);
  claim := claim_announcements();
  assert jsonb_array_length(claim->'payments') = 0,
    '34a FAILED: an unpaid entry was announced as a payment';
  raise notice 'ok   34a unpaid entry -> not announced';

  -- 34b. ticking them paid announces once, with the money worked out
  update league_entries set paid = true where league_id = lid and player_id = pid;
  claim := claim_announcements();
  assert jsonb_array_length(claim->'payments') = 1,
    format('34b FAILED: expected 1 payment, got %s', jsonb_array_length(claim->'payments'));
  assert claim->'payments'->0->>'username' = 'newbie', '34b FAILED: wrong username';

  select (claim->'payments'->0->>'pot')::int,
         (claim->'payments'->0->>'prize_money')::int into pot, prize;
  -- pot = entry fee x paid entries; prize money = pot less the admin's cut,
  -- read from the league's own admin_pc rather than a hardcoded 0.9 as the World Cup bot did.
  assert pot = 500 * (select count(*) from league_entries where league_id = lid and paid),
    format('34b FAILED: pot %s does not match fee x paid entries', pot);
  assert prize = floor(pot * (100 - (select admin_pc from leagues where id = lid)) / 100.0),
    format('34b FAILED: prize money %s ignores the admin cut', prize);
  raise notice 'ok   34b marked paid -> announced with pot % and prize money %', pot, prize;

  -- 34c. no duplicate on a second call
  claim := claim_announcements();
  assert jsonb_array_length(claim->'payments') = 0,
    '34c FAILED: the same payment was announced twice';
  raise notice 'ok   34c second caller -> nothing';

  -- 34d. un-ticking and re-ticking must NOT announce again. An admin correcting
  --      a mis-click should not make the chat think money arrived twice.
  update league_entries set paid = false where league_id = lid and player_id = pid;
  update league_entries set paid = true  where league_id = lid and player_id = pid;
  claim := claim_announcements();
  assert jsonb_array_length(claim->'payments') = 0,
    '34d FAILED: correcting a mis-click re-announced the payment';
  raise notice 'ok   34d unpaid -> paid again -> still not re-announced';

  raise notice '== 34. payments: announced once, pot and prize money from real settings';
end $$;

-- ---------------------------------------------------------------- 35. privileges
do $$
declare caught boolean; pid uuid; n int;
begin
  select id into pid from players where username = 'secondone';

  set local role authenticated;
  perform set_config('request.jwt.claim.sub','dddddddd-0000-0000-0000-000000000010', true);

  -- 35a. a player cannot claim the queue, so cannot silently swallow their own
  --      signup announcement before the admin ever sees it
  caught := false;
  begin
    perform claim_announcements();
  exception when insufficient_privilege then caught := true; end;
  assert caught, '35a FAILED: a player was able to claim the announcement queue';
  raise notice 'ok   35a player calling claim_announcements() -> denied';

  -- 35b. nor write announced_at directly through the column grant
  caught := false;
  begin
    update players set announced_at = now() where id = auth.uid();
    if not found then caught := true; end if;
  exception when insufficient_privilege then caught := true; end;
  assert caught, '35b FAILED: a player set their own announced_at';
  raise notice 'ok   35b player writing announced_at -> denied by column grant';

  -- 35c. nor paid_announced_at, which would let them re-trigger a payment
  --      announcement and inflate the pot in the chat
  caught := false;
  begin
    update league_entries set paid_announced_at = null where player_id = auth.uid();
    if not found then caught := true; end if;
  exception when insufficient_privilege then caught := true; end;
  assert caught, '35c FAILED: a player cleared paid_announced_at';
  raise notice 'ok   35c player clearing paid_announced_at -> denied';

  -- 35d. a non-admin gets nothing from the read-only peek
  assert pending_announcements() is null,
    '35d FAILED: a non-admin could read the announcement backlog';
  raise notice 'ok   35d non-admin reading pending_announcements() -> null';

  reset role;
  raise notice '== 35. privileges: the queue is service-role only, in both directions';
end $$;

\echo ''
\echo '  SUITE 12 PASSED'
