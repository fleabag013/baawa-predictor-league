-- =============================================================================
-- Migration 0033 — "paid" means paid for THIS league
--
-- has_paid_entry() asked whether the player had ever paid for anything:
--
--     select exists (select 1 from league_entries le
--                     where le.player_id = auth.uid() and le.paid)
--
-- No league. So the moment a second league opened, all 27 people who paid into
-- Early Doors read as paid for Finding Feet. They were shown the full
-- dashboard and the predictions page and never saw the payment gate.
--
-- The database was never actually fooled: every write policy in 0011 joins
-- `le.league_id = m.league_id`, so their picks were refused. The result was the
-- worst of both worlds — the app said they were in, the save said no, and the
-- error they got was about row-level security rather than "pay up". This is
-- the one place the league was missing.
--
-- Also adds current_league_id(), because four different parts of this app had
-- each decided for themselves what "the current league" means and they did not
-- agree. This is the server's copy of the rule the client already uses:
-- the active league, else the next one due, else the most recent.
-- =============================================================================

create or replace function current_league_id()
returns bigint
language sql
stable
as $$
  select coalesce(
    (select id from leagues where status = 'active'              order by sequence      limit 1),
    (select id from leagues where status in ('open','upcoming')  order by sequence      limit 1),
    (select id from leagues                                      order by sequence desc limit 1)
  );
$$;

comment on function current_league_id() is
  'The league the app considers current: active, else the next one due, else the most recent. Mirrors pickCurrentLeague() on the client — if one changes, change both.';

create or replace function has_paid_entry()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from league_entries le
     where le.player_id = auth.uid()
       and le.paid
       and le.league_id = current_league_id()
  );
$$;

comment on function has_paid_entry() is
  'Has this player paid for the CURRENT league. Deliberately not "ever paid" — a new season is a new entry fee.';

grant execute on function has_paid_entry()  to authenticated;
grant execute on function current_league_id() to authenticated, anon;
