-- =============================================================================
-- Migration 0037 — the odds allowance cannot be spent to zero
--
-- On 30 Sep the key had used 500 of 500 free credits and odds had not updated
-- since 21 Aug. Our own cadence (odds_due, 0021) tops out around 150 a month,
-- so either something else was using the key or the sync was retrying far more
-- than it meant to. The likely leak on our side: a timed-out request never stamped
-- odds_refreshed_at, so the next tick 15 minutes later tried again, and a
-- request that times out on our side can still be charged on theirs.
--
-- Two guards, one here and one in api/sync.js:
--
--   1. The API reports the credits left on every response. We now keep that
--      number, and below a floor of 20 we stop asking for the rest of the
--      calendar month. 20 is kept back so a leak cannot take the last credits
--      before a match day. In a new month the sync is allowed one call, which
--      records the fresh number: if the allowance has reset, normal service
--      resumes; if not, the guard closes again after spending one credit.
--
--   2. (sync.js) Every attempt stamps odds_refreshed_at, timeouts included, so
--      a failing feed backs off on the normal cadence instead of every tick.
--
-- odds_status() says WHY a tick is not calling, so the sync response can too.
-- odds_due() stays, defined on top of it, because suite 18 and the sync both
-- read it and it should keep meaning exactly "call now".
-- =============================================================================

alter table settings
  add column if not exists odds_credits_remaining integer,
  add column if not exists odds_credits_at        timestamptz;

comment on column settings.odds_credits_remaining is
  'Credits left on the-odds-api.com key, from the x-requests-remaining header of the last call. NULL = not yet known.';

/** The floor, in one place. */
create or replace function odds_credit_floor()
returns integer language sql immutable as $$ select 20 $$;

/**
 * 'due', 'not due', or why the allowance guard is holding.
 */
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
      select 1 from matches
       where status <> 'finished'
         and kickoff between now() and now() + interval '8 hours'
    ) then case when s.odds_refreshed_at < now() - interval '2 hours'  then 'due' else 'not due' end
    else   case when s.odds_refreshed_at < now() - interval '12 hours' then 'due' else 'not due' end
  end
  from settings s;
$$;

create or replace function odds_due()
returns boolean
language sql
stable
as $$
  select odds_status() = 'due';
$$;

/** Keep what the API said. Called by the sync after every answered request. */
create or replace function record_odds_credits(p_remaining integer)
returns void
language sql
security definer
set search_path = public
as $$
  update settings
     set odds_credits_remaining = p_remaining,
         odds_credits_at        = now()
   where p_remaining is not null;
$$;

revoke execute on function record_odds_credits(integer) from anon, authenticated, public;
