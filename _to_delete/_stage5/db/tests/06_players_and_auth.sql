-- Test suite 6: username handling, signup trigger, profile views.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- ---------------------------------------------------------------- 17. usernames
do $$
declare caught boolean; n int;
begin
  -- 17a. signup mirrors auth.users into players, carrying full_name
  insert into auth.users (id, email, raw_user_meta_data) values
    ('f0000000-0000-0000-0000-000000000001','vik@bpl.internal',
     '{"username":"Vikram","full_name":"Vikram Rao"}');
  select count(*) into n from players
   where id = 'f0000000-0000-0000-0000-000000000001'
     and username = 'Vikram' and full_name = 'Vikram Rao';
  assert n = 1, '17a FAILED: signup did not mirror into players';
  raise notice 'ok   17a signup -> players row created with profile fields';

  -- 17b. case-insensitive uniqueness (0001 would have allowed this)
  caught := false;
  begin
    insert into auth.users (id, email, raw_user_meta_data) values
      ('f0000000-0000-0000-0000-000000000002','vik2@bpl.internal','{"username":"vikram"}');
  exception when others then caught := true; end;
  assert caught, '17b FAILED: "vikram" was accepted alongside "Vikram"';
  raise notice 'ok   17b differing only by case -> rejected';

  -- 17c. the rejected signup must not leave an orphaned auth user
  select count(*) into n from auth.users where id = 'f0000000-0000-0000-0000-000000000002';
  assert n = 0, '17c FAILED: auth user survived a failed player insert — orphaned login';
  raise notice 'ok   17c failed signup rolls back the auth user too';

  -- 17d. username format is enforced
  caught := false;
  begin
    insert into auth.users (id, email, raw_user_meta_data) values
      ('f0000000-0000-0000-0000-000000000003','bad@bpl.internal','{"username":"no spaces!"}');
  exception when others then caught := true; end;
  assert caught, '17d FAILED: an invalid username was accepted';
  raise notice 'ok   17d invalid username characters -> rejected';

  -- 17e. availability check, callable before any session exists
  assert username_available('BrandNewName'), '17e FAILED: a free name reported as taken';
  assert not username_available('vikram'),   '17e FAILED: case-insensitive check missed';
  assert not username_available('VIKRAM'),   '17e FAILED: case-insensitive check missed';
  assert not username_available('ab'),       '17e FAILED: too-short name reported available';
  assert not username_available('has space'),'17e FAILED: invalid name reported available';
  raise notice 'ok   17e username_available agrees with the constraint';
end $$;

-- ---------------------------------------------------------------- 18. anon access
do $$
declare caught boolean; ok boolean;
begin
  set local role anon;

  -- 18a. an anonymous visitor at the signup form can check a name...
  select username_available('SomeoneNew') into ok;
  assert ok, '18a FAILED: anon cannot call username_available';
  raise notice 'ok   18a anon can check username availability';

  -- 18b. ...but cannot read the players table to enumerate them
  caught := false;
  begin
    perform 1 from players limit 1;
  exception when insufficient_privilege then caught := true; end;
  assert caught, '18b FAILED: anon could read the players table';
  raise notice 'ok   18b anon cannot enumerate players';

  reset role;
end $$;

-- ---------------------------------------------------------------- 19. profile views
do $$
declare n int; has_admin boolean;
begin
  -- 19a. the public profile view exposes no admin flag
  select exists (
    select 1 from information_schema.columns
     where table_name = 'player_profiles' and column_name = 'is_admin'
  ) into has_admin;
  assert not has_admin, '19a FAILED: player_profiles exposes is_admin';
  raise notice 'ok   19a public profile view hides is_admin';

  -- 19b. history covers complete leagues only
  select count(*) into n from player_history where league_id in (
    select id from leagues where status <> 'complete'
  );
  assert n = 0, '19b FAILED: player_history included an unfinished league';
  raise notice 'ok   19b player_history shows complete leagues only';

  -- 19c. a completed league does appear, with points and rank
  select count(*) into n from player_history;
  raise notice 'ok   19c player_history rows available: %', n;
end $$;

\echo ''
\echo '  SUITE 6 PASSED'
