-- Test suite 24: closing registration, and the promise that the page is a
-- courtesy rather than the lock.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- ---------------------------------------------------------------- 81. the flag
do $$
begin
  assert signups_open() is true, '81a FAILED: registration is not open by default';
  raise notice 'ok   81a open by default — a fresh install lets people in';

  assert has_function_privilege('anon','signups_open()','execute'),
    '81b FAILED: a signed-out visitor cannot ask whether signups are open — which is the only moment they need to';
  assert not has_table_privilege('anon','settings','select'),
    '81b FAILED: anon can read the whole settings table, UPI details and all';
  raise notice 'ok   81b anon gets the one bit, not the table';

  raise notice '== 81. the flag is readable by exactly who needs it';
end $$;

-- ---------------------------------------------------------------- 82. the lock
begin;
do $$
declare caught boolean; n integer;
begin
  update settings set signups_open = false;
  assert signups_open() is false, '82a FAILED: the flag did not take';

  -- THE test. The signup page reading the flag is a courtesy; anyone can post
  -- straight at the auth endpoint, so the refusal has to happen in the database.
  caught := false;
  begin
    insert into auth.users (id, email, raw_user_meta_data)
    values ('c1050000-0000-4000-8000-000000000001','closed@bpl.internal','{"username":"closedout"}');
  exception when others then caught := true; end;
  assert caught, '82a FAILED: an account was created while registration was closed';
  raise notice 'ok   82a a direct insert is refused, not just the form';

  -- And nothing is left behind. A rejected signup that leaves an auth user
  -- creates a login with no player row — able to sign in, unable to exist.
  select count(*) into n from auth.users where email = 'closed@bpl.internal';
  assert n = 0, '82b FAILED: the auth user survived a refused signup';
  select count(*) into n from players where username = 'closedout';
  assert n = 0, '82b FAILED: a player row was created anyway';
  raise notice 'ok   82b the refusal rolls back cleanly, no orphaned login';

  -- 82c. reopening works, and the same account then goes in
  update settings set signups_open = true;
  insert into auth.users (id, email, raw_user_meta_data)
  values ('c1050000-0000-4000-8000-000000000002','reopened@bpl.internal','{"username":"reopened"}');
  select count(*) into n from players where username = 'reopened';
  assert n = 1, '82c FAILED: reopening did not let anybody in';
  raise notice 'ok   82c reopening lets the next one through';

  raise notice '== 82. closed means closed, at the database';
end $$;
rollback;

-- ---------------------------------------------------------------- 83. who may flip it
begin;
do $$
declare caught boolean;
begin
  update players set is_admin = true  where id = '11111111-1111-1111-1111-111111111111';
  update players set is_admin = false where id = '22222222-2222-2222-2222-222222222222';

  set local role authenticated;
  perform set_config('request.jwt.claim.sub','22222222-2222-2222-2222-222222222222', true);
  caught := false;
  begin
    perform admin_set_signups(false);
  exception when others then caught := true; end;
  assert caught, '83a FAILED: an ordinary player closed registration for everybody';
  reset role;
  assert signups_open() is true, '83a FAILED: it was closed anyway';
  raise notice 'ok   83a a player cannot close the league to everyone else';

  set local role authenticated;
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111', true);
  assert admin_set_signups(false) is false, '83b FAILED: an admin could not close it';
  assert admin_set_signups(true) is true,  '83b FAILED: an admin could not reopen it';
  reset role;
  raise notice 'ok   83b an admin can close and reopen it, and gets the new state back';

  raise notice '== 83. admin only, both directions';
end $$;
rollback;

\echo ''
\echo '  SUITE 24 PASSED'
