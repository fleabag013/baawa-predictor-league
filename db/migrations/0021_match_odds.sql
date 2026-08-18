-- =============================================================================
-- Migration 0021 — bookmaker odds on fixtures (display only)
--
-- What this is for: showing who the market thinks is favourite, next to each
-- fixture. It does NOT touch scoring. A pick on a 6% outsider is worth exactly
-- what a pick on the favourite is worth, same as it was yesterday — changing
-- that mid-season would rewrite a points system everyone has already agreed to.
--
-- ── Why decimal prices are stored rather than percentages ───────────────────
-- The three implied probabilities from a bookmaker's prices sum to more than
-- 100% — that excess is the margin, and how you strip it out is a judgement
-- call. Storing the raw prices keeps that judgement in one place in the client,
-- where it can be changed without a migration and without rewriting history.
--
-- ── Why a median across bookmakers rather than one book's price ─────────────
-- One book's price is that book's opinion plus its own position. The median of
-- everything the feed returns is steadier, has no single point of failure when
-- a book is missing a market, and sidesteps the question of whose odds these
-- are supposed to be. odds_books records how many prices went into it, so a
-- thin market is visible rather than disguised.
-- =============================================================================

alter table matches
  add column if not exists odds_home       numeric(7,3),
  add column if not exists odds_draw       numeric(7,3),
  add column if not exists odds_away       numeric(7,3),
  add column if not exists odds_books      integer,
  add column if not exists odds_updated_at timestamptz;

-- All three or none: a match showing two of the three prices would render as a
-- broken row, and there is no sensible way to fill the gap.
--
-- Written with num_nonnulls rather than the obvious chain of `is null` /
-- `> 1` tests, because the obvious version does not work. A CHECK passes when
-- it evaluates to NULL, not just to true — so `odds_home > 1 and odds_draw > 1`
-- with a null draw is NULL, and a half-filled row goes straight in. Counting
-- the non-nulls first keeps every branch strictly true or false.
alter table matches drop constraint if exists matches_odds_sane;
alter table matches add constraint matches_odds_sane check (
  num_nonnulls(odds_home, odds_draw, odds_away) = 0
  or (num_nonnulls(odds_home, odds_draw, odds_away) = 3
      and odds_home > 1 and odds_draw > 1 and odds_away > 1)
);

comment on column matches.odds_home is
  'Median decimal price across the bookmakers the feed returned. Display only — no bearing on points.';
comment on column matches.odds_updated_at is
  'When these prices were last written. Null means the market had nothing for this fixture yet.';

-- -----------------------------------------------------------------------------
-- The refresh clock lives on settings, not on matches.
--
-- The obvious place to keep "when did we last ask for odds" is max(odds_updated_at)
-- across matches. That is wrong in the one case that matters: bookmakers only
-- post prices a week or two ahead, so early in the season a perfectly successful
-- fetch matches nothing and updates no rows. Read the clock off matches and it
-- never advances, the sync decides odds are due again fifteen minutes later, and
-- a 500-credit monthly allowance is gone in under a week.
--
-- So this records that we ASKED. matches.odds_updated_at records what we got.
-- -----------------------------------------------------------------------------
alter table settings add column if not exists odds_refreshed_at timestamptz;

/**
 * Should the next sync tick spend a credit on odds?
 *
 * Two speeds. Near a kickoff the price is worth having fresh, so two-hourly.
 * The rest of the time twice a day is more than enough for a number that is
 * only being looked at. Worst case lands around 150 credits a month against a
 * free allowance of 500, which leaves room for a heavy fixture week without
 * anyone having to think about it.
 */
create or replace function odds_due()
returns boolean
language sql
stable
as $$
  select case
    when (select odds_refreshed_at from settings) is null then true
    when exists (
      select 1 from matches
       where status <> 'finished'
         and kickoff between now() and now() + interval '8 hours'
    ) then (select odds_refreshed_at from settings) < now() - interval '2 hours'
    else (select odds_refreshed_at from settings) < now() - interval '12 hours'
  end;
$$;

/** Stamp the clock. Called whether or not the fetch matched anything. */
create or replace function mark_odds_refreshed()
returns void
language sql
security definer
set search_path = public
as $$
  update settings set odds_refreshed_at = now();
$$;

-- -----------------------------------------------------------------------------
-- Apply a batch of prices.
--
-- Matched the same way ESPN results are (0012): canonical team names inside a
-- ±3-day window, not by kickoff equality. The odds feed and the fixture feed
-- disagree about kickoff times more often than you would hope, and two clubs
-- meet twice a season months apart, so name plus a few days is unambiguous.
--
-- Unplayed fixtures only. Once a match is under way the feed returns in-play
-- prices, and a fixture list showing 'Arsenal 94%' at 80 minutes is not showing
-- a prediction, it is showing the score. Kickoff is the cutoff.
--
-- Unmatched rows are counted and returned rather than dropped: an unmatched
-- club is a missing row in team_aliases, and you want to know.
-- -----------------------------------------------------------------------------
create or replace function sync_odds(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_result jsonb;
begin
  with incoming as (
    select nullif(x->>'home','')              as home,
           nullif(x->>'away','')              as away,
           (x->>'kickoff')::timestamptz       as kickoff,
           nullif(x->>'home_price','')::numeric as home_price,
           nullif(x->>'draw_price','')::numeric as draw_price,
           nullif(x->>'away_price','')::numeric as away_price,
           coalesce(nullif(x->>'books','')::integer, 0) as books
      from jsonb_array_elements(p_rows) x
     where x->>'kickoff' is not null
  ),
  usable as (
    select * from incoming
     where home_price > 1 and draw_price > 1 and away_price > 1
  ),
  pairs as (
    select u.*, m.id,
           abs(extract(epoch from (m.kickoff - u.kickoff))) as gap
      from usable u
      join matches m
        on abs(extract(epoch from (m.kickoff - u.kickoff))) < 259200   -- ±3 days
       and team_matches(u.home, m.home)
       and team_matches(u.away, m.away)
     where m.kickoff > now()          -- never overwrite with an in-play price
       and m.status <> 'finished'
  ),
  best as (
    select distinct on (id) id, home_price, draw_price, away_price, books
      from pairs order by id, gap
  ),
  upd as (
    update matches m
       set odds_home = b.home_price,
           odds_draw = b.draw_price,
           odds_away = b.away_price,
           odds_books = b.books,
           odds_updated_at = now()
      from best b
     where m.id = b.id
    returning 1
  )
  select jsonb_build_object(
           'received',  (select count(*) from incoming),
           'priced',    (select count(*) from usable),
           'updated',   (select count(*) from upd),
           'unmatched', (select count(*) from usable u
                          where not exists (select 1 from pairs p
                                             where p.home = u.home and p.away = u.away))
         ) into v_result;
  return v_result;
end;
$$;

comment on function sync_odds(jsonb) is
  'Writes median bookmaker prices onto unplayed fixtures. Display only. An unmatched count above zero means a club name needs adding to team_aliases.';

-- Server-side only. The browser reads the columns; it never writes them.
revoke execute on function sync_odds(jsonb), mark_odds_refreshed()
  from authenticated, anon, public;
