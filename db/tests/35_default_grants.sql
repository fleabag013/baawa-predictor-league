-- Test suite 35: nothing is open just because Supabase opened it (0040).
--
-- Supabase's old default privileges give anon and authenticated ALL on every
-- new table and view in public. RLS covers the tables, but a view that runs as
-- its owner skips RLS, and Postgres lets you write through a simple one. So a
-- signed-out visitor could change a league's fee or prize split through
-- public_leagues. The stub now models those defaults; this suite holds the line.
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- ------------------------------------------- 120. the stub is as open as production
do $$
begin
  -- Nothing grants service_role anything explicitly, so this is only true if the
  -- stub's default privileges were in force. Without them the rest proves nothing.
  assert has_table_privilege('service_role', 'players', 'select'),
    '120a FAILED: the stub is not modelling Supabase''s default grants, so this suite tests nothing';
  raise notice 'ok   120a the stub hands out Supabase''s default grants';
end $$;

-- ------------------------------------------- 121. no view can be written through
do $$
declare bad text;
begin
  select string_agg(r.role || ' on ' || c.relname, ', ' order by c.relname, r.role) into bad
    from pg_class c
    cross join (values ('anon'), ('authenticated')) r(role)
   where c.relnamespace = 'public'::regnamespace and c.relkind = 'v'
     and (has_any_column_privilege(r.role, c.oid, 'insert, update')
          or has_table_privilege(r.role, c.oid, 'delete'));
  assert bad is null, format('121a FAILED: views open to writes: %s', bad);
  raise notice 'ok   121a every view in the schema is read-only to players and guests';
end $$;

-- The attack itself, rather than the privilege that allowed it.
begin;
do $$
declare r text; wrote text[] := '{}';
begin
  foreach r in array array['anon', 'authenticated'] loop
    execute format('set local role %I', r);
    begin
      update public_leagues set entry_fee = 1 where sequence = 4;
      wrote := wrote || (r || ' update');
    exception when insufficient_privilege then null; end;
    begin
      insert into public_leagues (slug, name, sequence, first_gw, last_gw, status, entry_fee, admin_pc, prize_pc)
      values ('fake', 'Fake', 7, 38, 38, 'upcoming', 1, 10, '{50,25,15}');
      wrote := wrote || (r || ' insert');
    exception when insufficient_privilege then null; end;
    begin
      delete from public_leagues where sequence = 6;
      wrote := wrote || (r || ' delete');
    exception when insufficient_privilege then null; end;
    reset role;
  end loop;
  assert cardinality(wrote) = 0,
    format('121b FAILED: leagues were changed through public_leagues: %s', array_to_string(wrote, ', '));
  raise notice 'ok   121b neither a guest nor a player can change, add or delete a league through the guest view';
end $$;
rollback;

-- ------------------------------------------- 122. the guest surface is an exact list
do $$
declare
  allowed text[] := array['club_form', 'clubs', 'gameweek_upsets', 'pl_standings', 'public_leagues', 'public_standings'];
  actual  text[];
  bad     text;
begin
  select array_agg(c.relname::text order by c.relname::text) into actual
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p')
     and has_any_column_privilege('anon', c.oid, 'select');
  -- Adding something to the guest view on purpose? Add it here too.
  assert actual = allowed, format('122a FAILED: a guest can read %s, expected %s', actual, allowed);
  raise notice 'ok   122a a guest can read the six guest objects and nothing else';

  select string_agg(c.relname, ', ' order by c.relname) into bad
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
     and (has_any_column_privilege('anon', c.oid, 'insert, update')
          or has_table_privilege('anon', c.oid, 'delete, truncate'));
  assert bad is null, format('122b FAILED: a guest has write access to: %s', bad);
  raise notice 'ok   122b a guest can write to no table at all';

  assert not has_function_privilege('anon', 'ping()', 'execute')
     and not has_function_privilege('authenticated', 'ping()', 'execute')
     and not has_function_privilege('anon', 'clear_moved_match(bigint, integer)', 'execute')
     and not has_function_privilege('authenticated', 'clear_moved_match(bigint, integer)', 'execute'),
    '122c FAILED: a server-only function is callable from a browser';
  assert has_function_privilege('service_role', 'ping()', 'execute'),
    '122c FAILED: the keep-alive can no longer call ping()';
  raise notice 'ok   122c ping() and clear_moved_match() are for the server only';
end $$;

-- ------------------------------------------- 123. the next table starts closed
begin;
create table grants_probe (id int);
do $$
begin
  assert not has_table_privilege('anon', 'grants_probe', 'select, insert, update, delete')
     and not has_table_privilege('authenticated', 'grants_probe', 'select, insert, update, delete'),
    '123a FAILED: a new table is open before anyone granted anything';
  raise notice 'ok   123a a new table needs an explicit GRANT';
end $$;
rollback;

-- ------------------------------------------- 124. players kept what the app uses
do $$
declare missing text;
begin
  select string_agg(v, ', ') into missing
    from unnest(array['standings', 'leagues', 'matches', 'players', 'settings', 'predictions', 'chips',
                      'league_entries', 'sideline_feed', 'player_profiles', 'player_history', 'player_picks',
                      'match_picks', 'match_stats', 'pick_status', 'clubs', 'club_form', 'pl_standings',
                      'gameweek_upsets']) v
   where not has_table_privilege('authenticated', v, 'select');
  assert missing is null, format('124a FAILED: a signed-in player lost: %s', missing);
  assert has_column_privilege('authenticated', 'predictions', 'home_score', 'insert')
     and has_column_privilege('authenticated', 'predictions', 'home_score', 'update')
     and has_column_privilege('authenticated', 'chips', 'match_id', 'insert')
     and has_column_privilege('authenticated', 'sideline_messages', 'body', 'insert')
     and has_column_privilege('authenticated', 'league_entries', 'player_id', 'insert'),
    '124b FAILED: a player can no longer pick, play a chip, post or join';
  raise notice 'ok   124 players can still read every screen, pick, play chips, post and join';
end $$;

\echo ''
\echo '  SUITE 35 PASSED'
