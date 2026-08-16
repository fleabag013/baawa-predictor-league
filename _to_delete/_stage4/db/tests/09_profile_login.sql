-- Test suite 9: editable profile fields, and login surviving a username change.
\set ON_ERROR_STOP on
set client_min_messages = notice;

insert into auth.users (id, email, raw_user_meta_data) values
  ('c1111111-0000-0000-0000-000000000001','oldname@bpl.internal','{"username":"oldname"}');

-- ---------------------------------------------------------------- 25. profile
do $$
declare uid uuid := 'c1111111-0000-0000-0000-000000000001'; t text; caught boolean;
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', uid::text, true);

  update players set tagline = 'wallahi, cooked!' where id = uid;
  select tagline into t from players where id = uid;
  assert t = 'wallahi, cooked!', '25a FAILED: tagline not saved';
  raise notice 'ok   25a own tagline is editable';

  update players set profile_background = 'https://example.com/bg.jpg' where id = uid;
  raise notice 'ok   25b own profile background is editable';

  -- but not somebody else's
  update players set tagline = 'hacked'
   where id <> uid and id in (select id from players where id <> uid limit 1);
  assert not exists (select 1 from players where tagline = 'hacked'),
    '25c FAILED: edited another player''s tagline';
  raise notice 'ok   25c cannot edit another player''s tagline';

  -- and still not is_admin
  caught := false;
  begin
    update players set is_admin = true where id = uid;
  exception when insufficient_privilege then caught := true; end;
  assert caught or not (select is_admin from players where id = uid),
    '25d FAILED: self-promotion is possible again';
  raise notice 'ok   25d still cannot self-promote';

  reset role;
  raise notice '== 25. profile: tagline and background editable, nothing else';
end $$;

-- ---------------------------------------------------------------- 26. login lookup
do $$
declare e text;
begin
  set local role anon;

  select login_email('oldname') into e;
  assert e = 'oldname@bpl.internal', format('26a FAILED: got %s', e);
  raise notice 'ok   26a anon can resolve a username to its login email';

  select login_email('OLDNAME') into e;
  assert e = 'oldname@bpl.internal', '26b FAILED: lookup is case-sensitive';
  raise notice 'ok   26b lookup is case-insensitive';

  select login_email('nobody') into e;
  assert e is null, '26c FAILED: unknown username did not return NULL';
  raise notice 'ok   26c unknown username -> NULL (reported as a bad PIN)';

  reset role;
end $$;

-- ---------------------------------------------------------------- 27. rename
do $$
declare uid uuid := 'c1111111-0000-0000-0000-000000000001'; e text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', uid::text, true);
  update players set username = 'newname' where id = uid;
  reset role;

  set local role anon;
  -- THE POINT OF ALL THIS: the email never moved, so login still resolves.
  select login_email('newname') into e;
  assert e = 'oldname@bpl.internal',
    format('27a FAILED: after rename, lookup gave %s', e);
  raise notice 'ok   27a after a rename, the new username still resolves to the original email';

  select login_email('oldname') into e;
  assert e is null, '27b FAILED: the old username still works';
  raise notice 'ok   27b the old username stops working, as it should';

  reset role;
  raise notice '== 27. rename: changing your username no longer breaks your login';
end $$;

\echo ''
\echo '  SUITE 9 PASSED'
