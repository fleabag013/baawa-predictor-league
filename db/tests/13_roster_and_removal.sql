-- Test suite 13: the roster, entry creation, and guarded removal.
--
-- The first block is the important one. It reproduces the deadlock that shipped:
-- a player who signs up and never joins was invisible to the admin, so nobody
-- could mark them paid, so the payment gate never let them in. If admin_roster()
-- ever goes back to starting FROM league_entries, test 36a fails.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- An admin to act as, and a fresh signup who has NOT joined anything.
insert into auth.users (id, email, raw_user_meta_data) values
  ('f0000000-0000-0000-0000-00000000000a','boss@x',  '{"username":"boss","full_name":"The Boss"}'),
  ('f0000000-0000-0000-0000-00000000000b','fresh@x', '{"username":"freshmeat","full_name":"Fresh Meat"}'),
  ('f0000000-0000-0000-0000-00000000000c','doomed@x','{"username":"doomed"}');
update players set is_admin = true where username = 'boss';

-- ---------------------------------------------------------------- 36. the roster
do $$
declare n int; r record;
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','f0000000-0000-0000-0000-00000000000a', true);

  -- 36a. THE regression. freshmeat has a players row and no league_entries row.
  select count(*) into n from admin_roster(1) where username = 'freshmeat';
  assert n = 1, '36a FAILED: a signup with no entry is invisible to the admin — '
                'this is the deadlock that locked every new player out';
  raise notice 'ok   36a signup with no entry -> still listed';

  select * into r from admin_roster(1) where username = 'freshmeat';
  assert r.joined = false, '36b FAILED: an entry-less player reported as joined';
  assert r.paid   = false, '36b FAILED: an entry-less player reported as paid';
  assert r.entry_id is null, '36b FAILED: an entry-less player has an entry id';
  raise notice 'ok   36b reported as not entered, not paid';

  -- 36c. full name comes through, so the admin can tell two similar names apart
  assert r.full_name = 'Fresh Meat', '36c FAILED: full name missing from the roster';
  raise notice 'ok   36c full name carried';

  reset role;

  -- 36d. non-admins get nothing at all
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','f0000000-0000-0000-0000-00000000000b', true);
  select count(*) into n from admin_roster(1);
  assert n = 0, format('36d FAILED: a non-admin read %s roster rows', n);
  raise notice 'ok   36d non-admin -> empty roster';
  reset role;

  raise notice '== 36. roster: lists PLAYERS, so a signup cannot hide from the admin';
end $$;

-- ---------------------------------------------------------------- 37. mark paid
do $$
declare pid uuid; eid bigint; n int; caught boolean; r record;
begin
  select id into pid from players where username = 'freshmeat';

  set local role authenticated;
  perform set_config('request.jwt.claim.sub','f0000000-0000-0000-0000-00000000000a', true);

  -- 37a. marking paid CREATES the entry. The old client-side
  --      `update ... where id = null` matched no rows and reported success.
  eid := admin_set_paid(pid, 1, true);
  assert eid is not null, '37a FAILED: no entry created';
  select * into r from admin_roster(1) where username = 'freshmeat';
  assert r.joined and r.paid, '37a FAILED: entry created but not marked paid';
  raise notice 'ok   37a mark paid with no entry -> entry created and paid';

  -- 37b. and now the gate lets them through
  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','f0000000-0000-0000-0000-00000000000b', true);
  assert has_paid_entry(), '37b FAILED: still gated after being marked paid';
  raise notice 'ok   37b has_paid_entry() -> true, the loop is broken';
  reset role;

  -- 37c. idempotent, and un-ticking works
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','f0000000-0000-0000-0000-00000000000a', true);
  assert admin_set_paid(pid, 1, true) = eid, '37c FAILED: a second call made a second entry';
  perform admin_set_paid(pid, 1, false);
  select count(*) into n from league_entries where player_id = pid and league_id = 1;
  assert n = 1, format('37c FAILED: %s entries for one player in one league', n);
  perform admin_set_paid(pid, 1, true);
  raise notice 'ok   37c repeat calls -> one entry, flag follows the argument';
  reset role;

  -- 37d. a non-admin cannot mark anyone paid, including themselves
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','f0000000-0000-0000-0000-00000000000c', true);
  caught := false;
  begin
    perform admin_set_paid((select id from players where username='doomed'), 1, true);
  exception when insufficient_privilege then caught := true; end;
  assert caught, '37d FAILED: a player marked themselves paid — the pot is now fiction';
  raise notice 'ok   37d non-admin marking paid -> denied';
  reset role;

  raise notice '== 37. mark paid: creates the missing entry, admin only';
end $$;

-- ---------------------------------------------------------------- 38. mark + undo
do $$
declare pid uuid; caught boolean; n int; marked timestamptz;
begin
  select id into pid from players where username = 'doomed';
  -- Seeded directly, not through admin_set_paid(): outside a `set local role`
  -- block auth.uid() is null, so is_admin() is false and the RPC would refuse.
  insert into league_entries (league_id, player_id, paid) values (1, pid, true)
  on conflict (league_id, player_id) do update set paid = true;

  -- This suite brings its own match. An earlier draft picked up 'm9' from suite
  -- 1, which the sync tests in suite 5 remove — so the INSERT ... SELECT matched
  -- nothing, inserted nothing silently, and the assertion below then "proved"
  -- that marking a player had destroyed their picks.
  insert into matches (league_id, external_id, gameweek, home, away, kickoff, status)
  values (1, 'rm_future', 3, 'Brighton', 'Wolves', now() + interval '6 days', 'scheduled');
  insert into predictions (match_id, player_id, home_score, away_score)
  select id, pid, 1, 1 from matches where external_id = 'rm_future';

  set local role authenticated;
  perform set_config('request.jwt.claim.sub','f0000000-0000-0000-0000-00000000000a', true);

  -- 38a. marking hides them from the leaderboard without destroying anything
  marked := admin_mark_for_deletion(pid);
  assert marked is not null, '38a FAILED: no mark timestamp returned';
  select count(*) into n from standings where username = 'doomed';
  assert n = 0, '38a FAILED: a removed player is still on the leaderboard';

  -- Counted with the role RESET, deliberately. As `authenticated` this select is
  -- subject to predictions_read, which hides another player's pick until the
  -- match locks — so an earlier draft read 0 here and reported that marking had
  -- destroyed the data. The question being asked is "does the row still exist",
  -- which is a question about storage, not about visibility.
  reset role;
  select count(*) into n from predictions where player_id = pid;
  assert n = 1, '38a FAILED: marking destroyed data — it must be reversible';
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','f0000000-0000-0000-0000-00000000000a', true);
  raise notice 'ok   38a marked -> off the leaderboard, picks still on disk';

  -- 38b. and locked out, using the same NULL as an unknown username so the
  --      login form still cannot be used to enumerate accounts
  assert login_email('doomed') is null, '38b FAILED: a removed player can still sign in';
  raise notice 'ok   38b marked -> cannot sign in';

  -- 38c. undo puts everything back
  perform admin_cancel_deletion(pid);
  select count(*) into n from standings where username = 'doomed';
  assert n = 1, '38c FAILED: undo did not restore them to the leaderboard';
  assert login_email('doomed') is not null, '38c FAILED: undo did not restore their login';
  raise notice 'ok   38c undo -> back on the leaderboard, login works';

  -- 38d. purging without marking first is refused. This is the whole point of
  --      the two-step: one mis-click must not be able to destroy an account.
  caught := false;
  begin
    perform admin_purge_player(pid);
  exception when others then caught := true; end;
  assert caught, '38d FAILED: purged in one step, with no undo window';
  select count(*) into n from players where id = pid;
  assert n = 1, '38d FAILED: the player was actually deleted';
  raise notice 'ok   38d purge without marking -> refused';

  reset role;
  raise notice '== 38. removal step one: reversible, and purge cannot skip it';
end $$;

-- ---------------------------------------------------------------- 39. the guards
do $$
declare pid uuid; boss uuid; caught boolean;
begin
  select id into pid  from players where username = 'doomed';
  select id into boss from players where username = 'boss';

  set local role authenticated;
  perform set_config('request.jwt.claim.sub','f0000000-0000-0000-0000-00000000000a', true);

  -- 39a. you cannot remove yourself. Doing so while holding the only admin
  --      account would lock everybody out of the panel for good.
  caught := false;
  begin
    perform admin_mark_for_deletion(boss);
  exception when others then caught := true; end;
  assert caught, '39a FAILED: an admin removed their own account';
  raise notice 'ok   39a removing yourself -> refused';

  -- 39b. nor another admin without demoting them first
  reset role;
  update players set is_admin = true where username = 'freshmeat';
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','f0000000-0000-0000-0000-00000000000a', true);
  caught := false;
  begin
    perform admin_mark_for_deletion((select id from players where username='freshmeat'));
  exception when others then caught := true; end;
  assert caught, '39b FAILED: an admin was removed without being demoted';
  raise notice 'ok   39b removing an admin -> refused until demoted';

  -- 39c. a non-admin cannot remove anybody
  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','f0000000-0000-0000-0000-00000000000c', true);
  caught := false;
  begin
    perform admin_mark_for_deletion(boss);
  exception when insufficient_privilege then caught := true; end;
  assert caught, '39c FAILED: a non-admin removed a player';
  raise notice 'ok   39c non-admin removing -> denied';

  -- 39d. nor write pending_delete_at directly to un-remove themselves
  caught := false;
  begin
    update players set pending_delete_at = null where id = auth.uid();
    if not found then caught := true; end if;
  exception when insufficient_privilege then caught := true; end;
  assert caught, '39d FAILED: a player cleared their own removal mark';
  raise notice 'ok   39d player writing pending_delete_at -> denied by column grant';

  reset role;
  raise notice '== 39. guards: no self-removal, no admin removal, no self-service';
end $$;

-- ---------------------------------------------------------------- 40. the purge
do $$
declare pid uuid; res jsonb; n int;
begin
  select id into pid from players where username = 'doomed';

  set local role authenticated;
  perform set_config('request.jwt.claim.sub','f0000000-0000-0000-0000-00000000000a', true);

  perform admin_mark_for_deletion(pid);
  res := admin_purge_player(pid);
  assert res->>'username' = 'doomed', '40a FAILED: wrong player reported deleted';
  assert (res->>'picks_deleted')::int = 1,
    format('40a FAILED: reported %s picks deleted, expected 1', res->>'picks_deleted');
  raise notice 'ok   40a purge after marking -> deleted, and reports what went';

  reset role;

  -- 40b. nothing is left behind. An orphaned prediction would keep scoring and
  --      keep appearing in pick sheets under a player who no longer exists.
  select count(*) into n from players where id = pid;
  assert n = 0, '40b FAILED: players row survived';
  select count(*) into n from auth.users where id = pid;
  assert n = 0, '40b FAILED: the login survived — they could still sign in';
  select count(*) into n from predictions where player_id = pid;
  assert n = 0, '40b FAILED: predictions orphaned';
  select count(*) into n from league_entries where player_id = pid;
  assert n = 0, '40b FAILED: league entry orphaned — still counting towards the pot';
  select count(*) into n from chips where player_id = pid;
  assert n = 0, '40b FAILED: chips orphaned';
  raise notice 'ok   40b login, profile, entry, picks and chips all gone together';

  raise notice '== 40. purge: complete, and nothing keeps scoring afterwards';
end $$;

-- ---------------------------------------------------------------- 41. qr amount
do $$
begin
  -- The QR image encodes a fixed ₹500. The fee lives in a table and can change.
  -- The column exists so the payment page can notice they have diverged rather
  -- than cheerfully showing a QR that charges the wrong amount.
  update settings set qr_amount = 500;
  assert (select qr_amount from settings) = 500, '41a FAILED: qr_amount not stored';
  raise notice 'ok   41a qr_amount recorded';

  begin
    update settings set qr_amount = -1;
    raise exception '41b FAILED: a negative qr_amount was accepted';
  exception when check_violation then
    raise notice 'ok   41b negative qr_amount -> rejected';
  end;

  raise notice '== 41. qr amount: recorded so a fee change cannot silently diverge';
end $$;

\echo ''
\echo '  SUITE 13 PASSED'
