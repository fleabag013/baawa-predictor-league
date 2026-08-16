-- Test suite 8: admin capabilities via RLS, and the guards on them.
\set ON_ERROR_STOP on
set client_min_messages = notice;

insert into auth.users (id, email, raw_user_meta_data) values
  ('b1111111-0000-0000-0000-000000000001','adm@bpl.internal','{"username":"gaffer"}'),
  ('b1111111-0000-0000-0000-000000000002','pun@bpl.internal','{"username":"punter"}');
update players set is_admin = true where username = 'gaffer';
insert into league_entries (league_id, player_id, paid)
  select 1, id, false from players where username in ('gaffer','punter');
insert into matches (league_id, external_id, gameweek, home, away, kickoff, home_score, away_score, status)
  values (1,'adm_m',1,'Arsenal','Coventry', now() - interval '2 days', 1, 0, 'finished');

-- ---------------------------------------------------------------- 22. admin can
do $$
declare uid uuid := 'b1111111-0000-0000-0000-000000000001'; n int; v int;
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', uid::text, true);

  assert is_admin(), '22a FAILED: is_admin() false for an admin';
  raise notice 'ok   22a is_admin() true for the admin';

  update matches set home_score = 3, away_score = 1 where external_id = 'adm_m';
  get diagnostics n = row_count;
  assert n = 1, '22b FAILED: admin could not correct a score';
  raise notice 'ok   22b admin corrects a result';

  -- Scoped to this suite's own players; earlier suites also put entries in league 1.
  update league_entries set paid = true
   where league_id = 1
     and player_id in (select id from players where username in ('gaffer','punter'));
  get diagnostics n = row_count;
  assert n = 2, format('22c FAILED: marked %s entries paid, expected 2', n);
  raise notice 'ok   22c admin marks entries paid';

  update leagues set entry_fee = 500 where sequence = 1;
  get diagnostics n = row_count;
  assert n = 1, '22d FAILED: admin could not set the entry fee';
  raise notice 'ok   22d admin sets the entry fee';

  v := admin_rescore(1);
  raise notice 'ok   22e admin_rescore ran (% rows touched)', v;

  select count(*) into n from pick_status where league_id = 1;
  assert n > 0, '22f FAILED: admin sees no pick_status rows';
  raise notice 'ok   22f admin sees pick_status for everyone (% rows)', n;

  reset role;
  raise notice '== 22. admin: corrections, payments, fees, rescore, chase-up list';
end $$;

-- ---------------------------------------------------------------- 23. non-admin cannot
do $$
declare uid uuid := 'b1111111-0000-0000-0000-000000000002'; n int; caught boolean;
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', uid::text, true);

  assert not is_admin(), '23a FAILED: is_admin() true for an ordinary player';
  raise notice 'ok   23a is_admin() false for an ordinary player';

  update matches set home_score = 99 where external_id = 'adm_m';
  get diagnostics n = row_count;
  assert n = 0, '23b FAILED: an ordinary player rewrote a result';
  raise notice 'ok   23b ordinary player cannot correct a result';

  update league_entries set paid = true where league_id = 1;
  get diagnostics n = row_count;
  assert n = 0, '23c FAILED: an ordinary player marked themselves paid';
  raise notice 'ok   23c ordinary player cannot mark themselves paid';

  -- Direct column write: must be refused by the (deliberately absent) grant.
  caught := false;
  begin
    update players set is_admin = true where id = uid;
    if found then caught := false; else caught := true; end if;
  exception when insufficient_privilege then caught := true; end;
  assert caught, '23d FAILED: a player promoted themselves to admin by direct update';
  assert not (select is_admin from players where id = uid),
    '23d FAILED: the player is now an admin';
  raise notice 'ok   23d player cannot promote themselves by direct update';

  -- And not through the function either.
  caught := false;
  begin
    perform admin_set_admin(uid, true);
  exception when others then caught := true; end;
  assert caught, '23g FAILED: admin_set_admin let a non-admin promote themselves';
  raise notice 'ok   23g player cannot promote themselves via admin_set_admin';

  caught := false;
  begin
    perform admin_rescore(1);
  exception when others then caught := true; end;
  assert caught, '23e FAILED: an ordinary player triggered a rescore';
  raise notice 'ok   23e ordinary player cannot force a rescore';

  -- pick_status shows only your own row
  select count(distinct player_id) into n from pick_status where league_id = 1;
  assert n = 1, format('23f FAILED: ordinary player sees %s players in pick_status', n);
  raise notice 'ok   23f ordinary player sees only their own pick_status';

  reset role;
  raise notice '== 23. non-admin: every admin action refused';
end $$;

-- ---------------------------------------------------------------- 24. no escalation
do $$
declare uid uuid := 'b1111111-0000-0000-0000-000000000002'; caught boolean;
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', uid::text, true);

  -- Widening update grants for admins must not have opened up points.
  caught := false;
  begin
    update predictions set points = 500;
  exception when insufficient_privilege then caught := true; end;
  assert caught, '24a FAILED: points became writable';
  raise notice 'ok   24a points still unwritable, even after the admin grants';

  reset role;

  -- And an admin cannot write points either — scoring stays the function''s job.
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','b1111111-0000-0000-0000-000000000001', true);
  caught := false;
  begin
    update predictions set points = 500;
  exception when insufficient_privilege then caught := true; end;
  assert caught, '24b FAILED: the admin can hand-write points';
  raise notice 'ok   24b not even the admin can hand-write points';

  reset role;
  raise notice '== 24. no escalation: points remain recalculate_scores() only';
end $$;

\echo ''
\echo '  SUITE 8 PASSED'
