-- =============================================================================
-- Migration 0038 — fresh odds two hours before every kickoff, and three
--                  UPDATEs that Supabase was silently refusing
--
-- 1. CADENCE. Wanted: a price refresh two hours before every match, so the
--    number on the fixture is at most an hour old when picks lock (60 minutes
--    before kickoff). The old rule ("two-hourly while anything kicks off in
--    the next 8 hours") could leave a price 1h59m old at T-2h and did not tie
--    the refresh to kickoffs at all.
--
--    New rule, in odds_status():
--      - below the credit floor this month        -> paused (0037, unchanged)
--      - never fetched                            -> due
--      - a match kicks off within 2 hours and the
--        last fetch was before its T-2h mark       -> due
--      - last fetch older than 12 hours            -> due (baseline)
--      - otherwise                                 -> not due
--
--    One call prices every fixture, so matches sharing a kickoff time cost
--    one credit between them. A typical gameweek has 6-8 distinct kickoff
--    times: ~8 credits a gameweek plus ~60 a month for the baseline, about
--    100 a month against 500.
--
-- 2. THE BUG. Supabase runs pg_safeupdate for API requests, which refuses any
--    UPDATE or DELETE without a WHERE clause. Three functions did exactly that
--    to the one-row settings table:
--
--      mark_odds_refreshed()       -> odds_refreshed_at never set
--      mark_standings_refreshed()  -> standings_refreshed_at never set
--      admin_set_signups()         -> the admin toggle could not change it
--
--    The sync ignored the error from the two mark_ functions, so the odds clock
--    stayed "never" and every 15-minute tick was due: 96 calls a day. That is
--    how 500 credits went in a few days each month, and why odds_check showed
--    "last odds call: never" straight after a successful call. The standings
--    table was being refetched every tick for the same reason.
--
--    Local Postgres has no pg_safeupdate, which is why no suite caught it.
--    Suite 33 now fails on any function in the schema that updates or deletes
--    without a WHERE.
-- =============================================================================

create or replace function mark_odds_refreshed()
returns void
language sql
security definer
set search_path = public
as $$
  update settings set odds_refreshed_at = now() where id;
$$;

create or replace function mark_standings_refreshed()
returns void
language sql
security definer
set search_path = public
as $$
  update settings set standings_refreshed_at = now() where id;
$$;

create or replace function admin_set_signups(p_open boolean)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    raise exception 'Admins only';
  end if;
  update settings set signups_open = coalesce(p_open, true) where id;
  return (select signups_open from settings);
end;
$$;

create or replace function odds_status()
returns text
language sql
stable
as $$
  select case
    when s.odds_credits_remaining is not null
     and s.odds_credits_remaining < odds_credit_floor()
     and s.odds_credits_at >= date_trunc('month', now())
      then 'paused: ' || s.odds_credits_remaining || ' credits left, below the floor of '
           || odds_credit_floor() || ', until the 1st'
    when s.odds_refreshed_at is null then 'due'
    when exists (
      select 1 from matches m
       where m.status in ('scheduled', 'live')
         and m.kickoff >  now()
         and m.kickoff <= now() + interval '2 hours'
         and s.odds_refreshed_at < m.kickoff - interval '2 hours'
    ) then 'due'
    when s.odds_refreshed_at < now() - interval '12 hours' then 'due'
    else 'not due'
  end
  from settings s;
$$;

comment on function odds_status() is
  'due / not due / paused. Due when never fetched, when a match kicks off within 2h and the last fetch predates its T-2h mark, or every 12h. Paused below the credit floor for the rest of the month.';
