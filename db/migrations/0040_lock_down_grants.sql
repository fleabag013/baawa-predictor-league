-- =============================================================================
-- Migration 0040: take back the write access Supabase handed out by default
--
-- This project was created with Supabase's old default privileges, which give
-- anon and authenticated ALL on every new table and view in public. RLS covers
-- the tables. It does not cover views that run as their owner, and
-- public_leagues (0031, 0035) is one Postgres can write through: a signed-out
-- visitor could change or add leagues (fee, status, prize split) with the anon key.
-- standings was also readable signed out, full names included.
--
-- Keeps every grant the app uses. Removes the rest, and stops new objects
-- created by this role from being opened automatically.
-- =============================================================================

-- 1. Views are read-only for everybody.
do $$
declare v record;
begin
  for v in select c.oid::regclass as rel from pg_class c
            where c.relnamespace = 'public'::regnamespace and c.relkind = 'v'
  loop
    execute format('revoke insert, update, delete, truncate, references, trigger on %s from anon, authenticated', v.rel);
  end loop;
end $$;

-- 2. Signed-out visitors: nothing, then exactly the guest view (0020, 0023, 0031).
revoke all on all tables in schema public from anon;
grant select on public_leagues, public_standings, gameweek_upsets,
                clubs, pl_standings, club_form to anon;

-- 3. Tables whose migrations never revoked the default from signed-in players.
revoke all on heartbeat from authenticated;
revoke insert, update, delete, truncate, references, trigger on clubs from authenticated;
revoke truncate, references, trigger on team_aliases from authenticated;

-- 4. Functions only the server, or another function, should call.
revoke execute on function ping() from public, anon, authenticated;
revoke execute on function clear_moved_match(bigint, integer) from public, anon, authenticated;
grant  execute on function ping() to service_role;

-- 5. Anything created from now on starts closed and needs an explicit GRANT.
alter default privileges in schema public revoke all on tables    from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

-- Receipt: every row should read "ok".
select 'anon cannot write public_leagues' as check,
       case when has_table_privilege('anon','public_leagues','insert,update,delete') then 'PROBLEM' else 'ok' end as result
union all select 'players cannot write public_leagues',
       case when has_table_privilege('authenticated','public_leagues','insert,update,delete') then 'PROBLEM' else 'ok' end
union all select 'anon cannot read standings (full names)',
       case when has_table_privilege('anon','standings','select') then 'PROBLEM' else 'ok' end
union all select 'anon cannot read players, settings, entries',
       case when has_table_privilege('anon','players','select') or has_table_privilege('anon','settings','select')
              or has_table_privilege('anon','league_entries','select') then 'PROBLEM' else 'ok' end
union all select 'guests still see the leaderboard',
       case when has_table_privilege('anon','public_standings','select')
             and has_table_privilege('anon','public_leagues','select') then 'ok' else 'PROBLEM' end
union all select 'players still see the leaderboard',
       case when has_table_privilege('authenticated','standings','select') then 'ok' else 'PROBLEM' end
union all select 'service_role can still read players (PIN reset)',
       case when has_table_privilege('service_role','players','select') then 'ok' else 'PROBLEM' end;
