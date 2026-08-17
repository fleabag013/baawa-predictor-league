-- =============================================================================
-- Migration 0013 — Telegram announcements
--
-- Two events get announced to the admin's Telegram chat: a new player signing
-- up, and a player being marked paid.
--
-- ── Why this lives in the database ──────────────────────────────────────────
--
-- The World Cup app sent these straight from the browser, with the bot token
-- bundled into the JavaScript as VITE_TELEGRAM_BOT_TOKEN. Anyone who opened
-- devtools could read the token and post to the chat as the bot. That is why
-- nothing here is client-side: the token lives only in Vercel's server
-- environment, and the browser's only power is to say "there may be something
-- to send" — it cannot say what.
--
-- ── Why a claim, not a flag ─────────────────────────────────────────────────
--
-- Two things call this: the /api/notify endpoint the moment a player signs up,
-- and the 15-minute cron as a safety net for when a browser dies mid-signup.
-- Both can fire at once. So rather than "read the pending rows, send them, mark
-- them sent" — which double-sends under a race — claim_announcements() marks
-- and returns in a single statement. The row is claimed by exactly one caller;
-- the loser gets an empty list and sends nothing.
--
-- The cost of that choice is honest: if Telegram is down at the moment a row is
-- claimed, that announcement is lost rather than retried. For a five-line
-- "someone signed up" message that is the right trade — a retry queue would be
-- more machinery than the thing it protects.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. The claim marks.
--
-- Neither column is in any GRANT to `authenticated`, so a player cannot set
-- their own announced_at to suppress their signup notification, and cannot
-- clear somebody else's to spam the chat. Service role only.
-- -----------------------------------------------------------------------------

alter table players        add column if not exists announced_at      timestamptz;
alter table league_entries add column if not exists paid_announced_at timestamptz;

-- Everyone who already exists is treated as announced. Without this, the first
-- run after deploy would announce the entire league in one burst.
update players        set announced_at      = now() where announced_at      is null;
update league_entries set paid_announced_at = now() where paid_announced_at is null and paid;

create index if not exists players_unannounced_idx
  on players (announced_at) where announced_at is null;
create index if not exists entries_unannounced_idx
  on league_entries (paid_announced_at) where paid_announced_at is null;

-- -----------------------------------------------------------------------------
-- 2. Claim and return everything waiting to be announced.
--
-- Returns:
--   { "signups":  [ {username, full_name, joined_at, total_players} ],
--     "payments": [ {username, league, paid_count, pot, prize_money} ] }
--
-- Both arrays are empty when there is nothing to send, which is the common case
-- on a cron tick — the caller can return early without touching Telegram.
-- -----------------------------------------------------------------------------

create or replace function claim_announcements()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_signups  jsonb;
  v_payments jsonb;
  v_total    int;
begin
  -- Claim signups. FOR UPDATE SKIP LOCKED is implicit in the UPDATE: a
  -- concurrent caller blocks, then re-evaluates announced_at and finds it set.
  with claimed as (
    update players
       set announced_at = now()
     where announced_at is null
    returning username, full_name, created_at
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'username',  username,
           'full_name', full_name,
           'joined_at', created_at
         ) order by created_at), '[]'::jsonb)
    into v_signups
    from claimed;

  -- The player count is read after the claim, so it includes the new arrivals.
  select count(*) into v_total from players;

  with claimed as (
    update league_entries le
       set paid_announced_at = now()
     where le.paid and le.paid_announced_at is null
    returning le.player_id, le.league_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'username',    p.username,
           'full_name',   p.full_name,
           'league',      l.name,
           'paid_count',  cnt.paid_count,
           'pot',         l.entry_fee * cnt.paid_count,
           -- What actually goes out as prizes, after the admin's cut. Read from
           -- prize_split rather than hardcoded, so changing the split changes
           -- the number in the message too.
           'prize_money', floor(l.entry_fee * cnt.paid_count
                                * (100 - (select admin_pc from prize_split where id)) / 100.0)
         ) order by p.username), '[]'::jsonb)
    into v_payments
    from claimed c
    join players p on p.id = c.player_id
    join leagues l on l.id = c.league_id
    cross join lateral (
      select count(*) as paid_count
        from league_entries le2
       where le2.league_id = c.league_id and le2.paid
    ) cnt;

  return jsonb_build_object(
    'signups',       v_signups,
    'payments',      v_payments,
    'total_players', v_total
  );
end;
$$;

-- Service role only. The browser never calls this — it calls /api/notify, which
-- takes no arguments at all, so there is nothing for a caller to forge.
revoke execute on function claim_announcements() from authenticated, anon, public;

-- -----------------------------------------------------------------------------
-- 3. A way to look without claiming, for the admin panel and for debugging.
--    Read-only: calling it twice tells you the same thing twice.
--
--    A backlog here means the bot is not being reached — either the Telegram
--    env vars are unset on Vercel, or the token has been revoked.
-- -----------------------------------------------------------------------------

create or replace function pending_announcements()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case when is_admin() then jsonb_build_object(
    'signups',  (select count(*) from players where announced_at is null),
    'payments', (select count(*) from league_entries where paid and paid_announced_at is null)
  ) end;
$$;

revoke execute on function pending_announcements() from anon, public;
grant execute on function pending_announcements() to authenticated;
