-- Test suite 33: no function updates or deletes without a WHERE (0038).
--
-- Supabase runs pg_safeupdate for API requests and refuses an UPDATE or DELETE
-- with no WHERE. Local Postgres does not, so mark_odds_refreshed() passed every
-- suite here and failed every time in production: the odds clock never moved,
-- every sync tick called the odds API, and 500 credits went in days.
--
-- This scans every function body in the schema. It is a text check, so it is
-- deliberately simple: split on semicolons, and any statement that starts an
-- UPDATE ... SET or a DELETE FROM must mention WHERE.
\set ON_ERROR_STOP on
set client_min_messages = notice;

do $$
declare offenders text;
begin
  select string_agg(distinct p.proname, ', ' order by p.proname) into offenders
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
    cross join lateral regexp_split_to_table(
      regexp_replace(p.prosrc, '--[^\n]*', '', 'g'), ';') as stmt
   where p.prokind = 'f'
     and (stmt ~* '\mupdate\s+[a-z_\.]+(\s+[a-z_]+)?\s+set\M' or stmt ~* '\mdelete\s+from\M')
     and stmt !~* '\mwhere\M';
  assert offenders is null,
    format('111a FAILED: these functions update or delete with no WHERE, which Supabase refuses: %s', offenders);
  raise notice 'ok   111a every UPDATE and DELETE in a function has a WHERE';
  raise notice '== 111. nothing here depends on an unconditional write that production refuses';
end $$;

\echo ''
\echo '  SUITE 33 PASSED'
