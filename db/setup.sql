-- =============================================================================
-- Baawa Predictor League — Premier League 2026-27
-- COMPLETE SETUP. Paste this whole file into the Supabase SQL editor and run it.
--
-- Migrations 0001-0034 concatenated in order. Running it on a fresh Supabase
-- project gives you the full schema, RLS, scoring, sync and the six leagues.
--
-- Do NOT run db/00_supabase_stub.sql on Supabase — that exists only so the test
-- suite can run against a plain local Postgres.
--
-- AFTER running this, in the Supabase dashboard:
--   Authentication -> Sign In / Providers:
--     Email provider          ENABLED
--     Confirm email           OFF   (synthetic @bpl.internal addresses get no mail)
--     Allow new users         ON
--     Password requirements   leave permissive — a stricter setting rejects
--                             numeric PINs and blocks every signup
-- =============================================================================










-- ###########################################################################
-- ## 0001_initial_schema.sql
-- ###########################################################################

-- =============================================================================
-- Baawa Predictor League  ·  Premier League 2026-27
-- Migration 0001 — initial schema
--
-- Design notes carried from the World Cup post-mortem:
--   * One scoring constant, in one place: recalculate_scores(). No STAGE_POINTS.
--   * Joker and wildcard live in ONE table, so "one of each per gameweek" and
--     "they cannot share a match" are database constraints, not handler logic.
--   * A prediction's points column is not writable by the player (column grants).
--   * Nobody can read anyone else's pick before that match kicks off.
--   * Scoring is a plain callable function with no "did anything change" gate.
-- =============================================================================

-- =============================================================================
-- 1. LEAGUES
-- Six break-to-break leagues. Boundaries are stored as MATCHWEEK RANGES, not
-- dates: fixtures currently sit at provisional Sat-15:00 kickoffs and TV
-- selection will move them. starts_at/ends_at are a cache the sync refreshes
-- from the real fixture list — never author them by hand.
-- =============================================================================

create table leagues (
  id          bigint generated always as identity primary key,
  slug        text    not null unique,
  name        text    not null,
  sequence    integer not null unique,          -- display order, 1..6
  first_gw    integer not null check (first_gw between 1 and 38),
  last_gw     integer not null check (last_gw  between 1 and 38),
  entry_fee   integer not null default 0,       -- rupees
  status      text    not null default 'upcoming'
              check (status in ('upcoming','open','active','complete')),
  starts_at   timestamptz,                      -- derived: first kickoff
  ends_at     timestamptz,                      -- derived: last kickoff
  created_at  timestamptz not null default now(),
  check (last_gw >= first_gw)
);

comment on column leagues.starts_at is
  'Cache of the first kickoff in this league, refreshed by the fixtures sync. Entries close at this time.';

-- Prize split, as % of TOTAL pot. Single denominator on purpose: the World Cup
-- build expressed prizes as % of the pot *after* the admin cut, and the two
-- denominators caused repeated confusion. 15 + 50 + 25 + 10 = 100.
create table prize_split (
  id       boolean primary key default true check (id),
  admin_pc integer not null default 15,
  first_pc integer not null default 50,
  second_pc integer not null default 25,
  third_pc integer not null default 10,
  check (admin_pc + first_pc + second_pc + third_pc = 100)
);
insert into prize_split default values;

-- =============================================================================
-- 2. PLAYERS
-- Backed by Supabase Auth so auth.uid() exists and RLS can actually express
-- "this row is mine". The username + 6-digit-PIN UX is implemented in the app
-- as an email/password signup with a synthetic address (username@bpl.internal)
-- and the PIN as the password.
-- =============================================================================

create table players (
  id         uuid primary key references auth.users(id) on delete cascade,
  username   text not null unique,
  is_admin   boolean not null default false,
  created_at timestamptz not null default now(),
  constraint username_format check (username ~ '^[A-Za-z0-9_]{3,20}$')
);

-- Mirror new auth users into players. The app must pass username in the signup
-- metadata: supabase.auth.signUp({ email, password, options: { data: { username } } })
create or replace function handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  insert into public.players (id, username)
  values (new.id, new.raw_user_meta_data->>'username');
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function handle_new_user();

-- =============================================================================
-- 3. LEAGUE ENTRIES  — per-league membership and pot
-- =============================================================================

create table league_entries (
  id         bigint generated always as identity primary key,
  league_id  bigint not null references leagues(id) on delete cascade,
  player_id  uuid   not null references players(id) on delete cascade,
  paid       boolean not null default false,
  joined_at  timestamptz not null default now(),
  unique (league_id, player_id)
);

create index league_entries_player_idx on league_entries (player_id);

-- =============================================================================
-- 4. MATCHES
-- external_id is globally unique, not unique-per-league: a Premier League match
-- is one match. If a league boundary ever shifts, the fixture moves between
-- leagues rather than being duplicated into both.
--
-- home_score/away_score are the 90-MINUTE result. Extra time and penalties are
-- EXCLUDED. (No ET in the league, but the sync shares code with cup handling.)
-- =============================================================================

create table matches (
  id          bigint generated always as identity primary key,
  league_id   bigint  not null references leagues(id) on delete restrict,
  external_id text    not null unique,
  gameweek    integer not null check (gameweek between 1 and 38),
  home        text    not null,
  away        text    not null,
  home_logo   text,
  away_logo   text,
  kickoff     timestamptz not null,
  home_score  integer check (home_score >= 0),
  away_score  integer check (away_score >= 0),
  status      text not null default 'scheduled'
              check (status in ('scheduled','live','finished','postponed')),
  chat_posted boolean not null default false,
  updated_at  timestamptz not null default now(),

  -- Redundant against the primary key, but it gives the chips table something
  -- to point a composite foreign key at (see §6).
  unique (id, league_id, gameweek)
);

comment on column matches.home_score is
  '90-minute score. Extra time and penalties are excluded.';

create index matches_league_gw_idx on matches (league_id, gameweek);
create index matches_kickoff_idx   on matches (kickoff);

-- =============================================================================
-- 5. PREDICTIONS
-- No is_joker column. The chips table is the single source of truth for which
-- match a joker or wildcard sits on — storing it in both places is how the
-- World Cup build ended up with a scoring constant that drifted.
-- =============================================================================

create table predictions (
  id           bigint generated always as identity primary key,
  match_id     bigint not null references matches(id) on delete cascade,
  player_id    uuid   not null references players(id) on delete cascade,
  home_score   integer not null check (home_score between 0 and 99),
  away_score   integer not null check (away_score between 0 and 99),
  points       integer not null default 0,      -- written ONLY by recalculate_scores()
  submitted_at timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (match_id, player_id)
);

create index predictions_player_idx on predictions (player_id);

-- =============================================================================
-- 6. CHIPS  — joker and wildcard in one table
--
-- Three constraints do all the work that was scattered across four handlers in
-- the World Cup build:
--   unique (league_id, player_id, gameweek, kind)      one joker + one wildcard per GW
--   unique (league_id, player_id, gameweek, match_id)  they cannot share a match
--   fk (match_id, league_id, gameweek) -> matches      the chip is on a match that
--                                                      really is in that GW of that league
-- No triggers. No application logic. The bad states are unrepresentable.
-- =============================================================================

create table chips (
  id        bigint generated always as identity primary key,
  league_id bigint  not null,
  player_id uuid    not null references players(id) on delete cascade,
  gameweek  integer not null,
  kind      text    not null check (kind in ('joker','wildcard')),
  match_id  bigint  not null,
  placed_at timestamptz not null default now(),

  unique (league_id, player_id, gameweek, kind),
  unique (league_id, player_id, gameweek, match_id),

  foreign key (match_id, league_id, gameweek)
    references matches (id, league_id, gameweek) on delete cascade
);

create index chips_match_player_idx on chips (match_id, player_id);

-- =============================================================================
-- 7. HEARTBEAT  — Supabase pauses a free project after 7 days of no activity.
-- The longest gap between leagues is 21 days (20 Mar - 10 Apr 2027) and there
-- are no bonus rounds generating organic traffic, so this ping is the ONLY
-- thing keeping the project alive across a break. A write, not a read, so it
-- counts as database activity under any definition.
-- Point cron-job.org at it daily AND turn on its failure notifications.
-- =============================================================================

create table heartbeat (
  id        boolean primary key default true check (id),
  pinged_at timestamptz not null default now()
);
insert into heartbeat default values;

create or replace function ping()
returns timestamptz
language sql
security definer
set search_path = public
as $$
  update heartbeat set pinged_at = now() where id returning pinged_at;
$$;

-- =============================================================================
-- 8. updated_at triggers
-- =============================================================================

create or replace function touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger matches_touch     before update on matches
  for each row execute function touch_updated_at();
create trigger predictions_touch before update on predictions
  for each row execute function touch_updated_at();

-- =============================================================================
-- 9. SCORING
--
--   wrong outcome                     0
--   wrong outcome + wildcard          2      (insurance floor)
--   correct outcome                   3
--   correct outcome + joker           6
--   exact score                       5
--   exact score + joker              10
--
-- A wildcard on a correct pick does nothing — that is the point of it.
-- Joker and wildcard can never both apply, because they cannot share a match,
-- which also guarantees the chips join below returns at most one row.
--
-- No "did anything change" gate: call it whenever, as often as you like. It is
-- idempotent. Manual score corrections propagate on the next call, so there is
-- no need for the force-rescore endpoint the World Cup build required.
-- =============================================================================

create or replace function recalculate_scores(p_league_id bigint)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_changed integer;
  v_cleared integer;
begin
  with base as (
    select
      p.id as prediction_id,
      sign(p.home_score - p.away_score) = sign(m.home_score - m.away_score) as correct_outcome,
      p.home_score = m.home_score and p.away_score = m.away_score          as exact_score,
      c.kind                                                               as chip
    from predictions p
    join matches m on m.id = p.match_id
    left join chips c
      on c.match_id  = p.match_id
     and c.player_id = p.player_id
    where m.league_id = p_league_id
      and m.status    = 'finished'
      and m.home_score is not null
      and m.away_score is not null
  ),
  scored as (
    select
      prediction_id,
      case
        when not correct_outcome and chip = 'wildcard' then 2
        when not correct_outcome                       then 0
        when exact_score and chip = 'joker'            then 10
        when exact_score                               then 5
        when chip = 'joker'                            then 6
        else 3
      end as pts
    from base
  )
  update predictions p
     set points = s.pts
    from scored s
   where p.id = s.prediction_id
     and p.points is distinct from s.pts;
  get diagnostics v_changed = row_count;

  -- Anything not finished scores zero. Handles a match being un-finished after
  -- a postponement or a corrected result.
  update predictions p
     set points = 0
    from matches m
   where m.id = p.match_id
     and m.league_id = p_league_id
     and (m.status <> 'finished' or m.home_score is null or m.away_score is null)
     and p.points <> 0;
  get diagnostics v_cleared = row_count;

  return v_changed + v_cleared;
end;
$$;

-- =============================================================================
-- 10. STANDINGS
-- One query, server side. Tiebreak: points, then exact scores, then most
-- correct outcomes, then username for determinism.
-- >>> The tiebreak order needs sign-off before League 1 runs. <<<
-- =============================================================================

create view standings as
select
  le.league_id,
  le.player_id,
  pl.username,
  coalesce(sum(pr.points), 0)::integer                              as points,
  count(pr.id) filter (where pr.points in (5,10))::integer          as exact_scores,
  count(pr.id) filter (where pr.points > 0)::integer                as scoring_picks,
  count(pr.id)::integer                                             as picks_made,
  rank() over (
    partition by le.league_id
    order by coalesce(sum(pr.points), 0) desc,
             count(pr.id) filter (where pr.points in (5,10)) desc,
             count(pr.id) filter (where pr.points > 0) desc,
             pl.username asc
  )::integer                                                        as rank
from league_entries le
join players pl on pl.id = le.player_id
left join matches m      on m.league_id = le.league_id
left join predictions pr on pr.match_id = m.id and pr.player_id = le.player_id
group by le.league_id, le.player_id, pl.username;

-- =============================================================================
-- 11. ROW LEVEL SECURITY
-- =============================================================================

alter table leagues        enable row level security;
alter table players        enable row level security;
alter table league_entries enable row level security;
alter table matches        enable row level security;
alter table predictions    enable row level security;
alter table chips          enable row level security;
alter table prize_split    enable row level security;
alter table heartbeat      enable row level security;

-- Reference data: everyone reads, only the service role writes.
create policy leagues_read on leagues
  for select to authenticated using (true);
create policy matches_read on matches
  for select to authenticated using (true);
create policy prize_split_read on prize_split
  for select to authenticated using (true);

-- Players: all usernames visible (the leaderboard needs them); edit only your own.
create policy players_read on players
  for select to authenticated using (true);
create policy players_update_own on players
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- Entries: visible to all; you may enter yourself, but only before kickoff.
create policy entries_read on league_entries
  for select to authenticated using (true);
create policy entries_insert_own on league_entries
  for insert to authenticated
  with check (
    player_id = auth.uid()
    and exists (
      select 1 from leagues l
      where l.id = league_id
        and l.status in ('upcoming','open')
        and (l.starts_at is null or l.starts_at > now())
    )
  );
-- No update policy: `paid` is set by the admin via the service role.

-- ---------------------------------------------------------------------------
-- Predictions.
-- The read policy is the anti-cheat: your own picks are always visible, but
-- other people's only once that match has kicked off.
-- ---------------------------------------------------------------------------
create policy predictions_read on predictions
  for select to authenticated
  using (
    player_id = auth.uid()
    or exists (select 1 from matches m where m.id = match_id and m.kickoff <= now())
  );

create policy predictions_insert_own on predictions
  for insert to authenticated
  with check (
    player_id = auth.uid()
    and exists (
      select 1
        from matches m
        join league_entries le
          on le.league_id = m.league_id and le.player_id = auth.uid()
       where m.id = match_id
         and m.kickoff > now()
    )
  );

create policy predictions_update_own on predictions
  for update to authenticated
  using (
    player_id = auth.uid()
    and exists (select 1 from matches m where m.id = match_id and m.kickoff > now())
  )
  with check (
    player_id = auth.uid()
    and exists (select 1 from matches m where m.id = match_id and m.kickoff > now())
  );

-- ---------------------------------------------------------------------------
-- Chips. Same shape as predictions.
-- A chip locks at the kickoff of the match it sits on, and can be freely moved
-- until then. >>> Confirm this rule before League 1 runs. <<<
-- ---------------------------------------------------------------------------
create policy chips_read on chips
  for select to authenticated
  using (
    player_id = auth.uid()
    or exists (select 1 from matches m where m.id = match_id and m.kickoff <= now())
  );

create policy chips_write_own on chips
  for all to authenticated
  using (
    player_id = auth.uid()
    and exists (select 1 from matches m where m.id = match_id and m.kickoff > now())
  )
  with check (
    player_id = auth.uid()
    and exists (
      select 1
        from matches m
        join league_entries le
          on le.league_id = m.league_id and le.player_id = auth.uid()
       where m.id = match_id
         and m.kickoff > now()
    )
  );

-- =============================================================================
-- 12. COLUMN PRIVILEGES
-- RLS controls which ROWS you may touch; it says nothing about which COLUMNS.
-- Without this, a player could PATCH their own prediction row and set
-- points = 9999. Column-level grants are the fix.
-- =============================================================================

revoke all on predictions from authenticated;
grant select                                            on predictions to authenticated;
grant insert (match_id, player_id, home_score, away_score) on predictions to authenticated;
grant update (home_score, away_score)                   on predictions to authenticated;

revoke all on chips from authenticated;
grant select, delete                                    on chips to authenticated;
grant insert (league_id, player_id, gameweek, kind, match_id) on chips to authenticated;
grant update (match_id)                                 on chips to authenticated;

revoke all on league_entries from authenticated;
grant select                                            on league_entries to authenticated;
grant insert (league_id, player_id)                     on league_entries to authenticated;

revoke all on leagues, matches, prize_split from authenticated;
grant select on leagues, matches, prize_split, standings to authenticated;

revoke all on players from authenticated;
grant select on players to authenticated;
grant update (username) on players to authenticated;

-- Scoring is admin-only: it runs from the sync job under the service role.
revoke execute on function recalculate_scores(bigint) from authenticated, anon, public;

-- =============================================================================
-- 13. SEED — the six leagues
-- Derived from the released 2026-27 fixture list; every boundary verified
-- against the fixture API as containing no Premier League matches.
-- starts_at / ends_at are left NULL for the sync to populate.
-- =============================================================================

insert into leagues (slug, name, sequence, first_gw, last_gw, status) values
  ('opening',     'Opening',     1,  1,  5, 'open'),
  ('autumn',      'Autumn',      2,  6, 10, 'upcoming'),
  ('festive',     'Festive',     3, 11, 20, 'upcoming'),
  ('deep-winter', 'Deep Winter', 4, 21, 25, 'upcoming'),
  ('late-winter', 'Late Winter', 5, 26, 30, 'upcoming'),
  ('run-in',      'The Run-In',  6, 31, 38, 'upcoming');


-- ###########################################################################
-- ## 0002_lock_window_and_tiebreak.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0002 — 60-minute lock window, agreed tiebreak, admin plays
--
-- 1. Predictions and chips now lock 60 MINUTES BEFORE kickoff, not at kickoff.
-- 2. Because everything is frozen at lock time, picks are REVEALED at lock time
--    too — an hour of visible team sheets and banter before kick, with no way
--    left to change your mind. Revealing at kickoff instead would hide picks
--    for an hour after they stopped mattering.
-- 3. Tiebreak: points -> exact scores -> correct outcomes -> joker points.
-- 4. The admin plays. Nothing structural to enforce, but see the note at the
--    bottom about the service key.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. The lock rule lives in ONE place: a generated column.
-- Policies and the UI both read matches.lock_at. Changing 60 to 90 minutes is a
-- single-line migration rather than a hunt through six policies — the same
-- mistake as STAGE_POINTS living in three files, avoided in advance.
-- -----------------------------------------------------------------------------

-- Postgres treats `timestamptz - interval` as STABLE, not IMMUTABLE, because an
-- interval containing months or days depends on the session timezone. A pure
-- 60-minute interval does not — timestamptz is a UTC instant and subtracting a
-- fixed number of seconds is plain arithmetic. So the IMMUTABLE promise below is
-- a true one, and it is what lets lock_at be a generated column.
create or replace function lock_time(p_kickoff timestamptz)
returns timestamptz
language sql
immutable
parallel safe
as $$ select p_kickoff - interval '60 minutes'; $$;

alter table matches
  add column lock_at timestamptz
  generated always as (lock_time(kickoff)) stored;

comment on column matches.lock_at is
  'Predictions and chips for this match lock here: 60 minutes before kickoff. Picks also become publicly visible at this moment.';

create index matches_lock_at_idx on matches (lock_at);

-- -----------------------------------------------------------------------------
-- 2. Re-point every policy at lock_at.
-- -----------------------------------------------------------------------------

drop policy predictions_read       on predictions;
drop policy predictions_insert_own on predictions;
drop policy predictions_update_own on predictions;
drop policy chips_read             on chips;
drop policy chips_write_own        on chips;

-- Your own picks always; everyone else's once the match has locked.
create policy predictions_read on predictions
  for select to authenticated
  using (
    player_id = auth.uid()
    or exists (select 1 from matches m where m.id = match_id and m.lock_at <= now())
  );

create policy predictions_insert_own on predictions
  for insert to authenticated
  with check (
    player_id = auth.uid()
    and exists (
      select 1
        from matches m
        join league_entries le
          on le.league_id = m.league_id and le.player_id = auth.uid()
       where m.id = match_id
         and m.lock_at > now()
    )
  );

create policy predictions_update_own on predictions
  for update to authenticated
  using (
    player_id = auth.uid()
    and exists (select 1 from matches m where m.id = match_id and m.lock_at > now())
  )
  with check (
    player_id = auth.uid()
    and exists (select 1 from matches m where m.id = match_id and m.lock_at > now())
  );

-- Chips follow the same clock. One rule to explain: everything about a match
-- locks an hour before it starts.
create policy chips_read on chips
  for select to authenticated
  using (
    player_id = auth.uid()
    or exists (select 1 from matches m where m.id = match_id and m.lock_at <= now())
  );

create policy chips_write_own on chips
  for all to authenticated
  using (
    player_id = auth.uid()
    and exists (select 1 from matches m where m.id = match_id and m.lock_at > now())
  )
  with check (
    player_id = auth.uid()
    and exists (
      select 1
        from matches m
        join league_entries le
          on le.league_id = m.league_id and le.player_id = auth.uid()
       where m.id = match_id
         and m.lock_at > now()
    )
  );

-- -----------------------------------------------------------------------------
-- 3. Standings with the agreed tiebreak.
--
-- Note on "correct outcomes": a wildcard-saved pick scores 2 but was WRONG, so
-- it must NOT count. Correct outcomes are points in (3,5,6,10); a naive
-- "points > 0" would quietly count wildcard saves as correct picks and hand a
-- tiebreak to the player who guessed worst.
--
-- `rank` uses only the four agreed criteria, so a genuine four-way tie shows as
-- a joint rank rather than being silently broken by something arbitrary.
-- `ordering` exists purely to give the UI a stable row order.
-- -----------------------------------------------------------------------------

drop view standings;

create view standings as
select
  le.league_id,
  le.player_id,
  pl.username,
  coalesce(sum(pr.points), 0)::integer                          as points,
  count(pr.id) filter (where pr.points in (5,10))::integer      as exact_scores,
  count(pr.id) filter (where pr.points in (3,5,6,10))::integer  as correct_outcomes,
  coalesce(sum(pr.points) filter (where c.kind = 'joker'), 0)::integer as joker_points,
  count(pr.id) filter (where pr.points = 2)::integer            as wildcard_saves,
  count(pr.id)::integer                                         as picks_made,
  rank() over (
    partition by le.league_id
    order by coalesce(sum(pr.points), 0)                                  desc,
             count(pr.id) filter (where pr.points in (5,10))              desc,
             count(pr.id) filter (where pr.points in (3,5,6,10))          desc,
             coalesce(sum(pr.points) filter (where c.kind = 'joker'), 0)  desc
  )::integer                                                    as rank,
  row_number() over (
    partition by le.league_id
    order by coalesce(sum(pr.points), 0)                                  desc,
             count(pr.id) filter (where pr.points in (5,10))              desc,
             count(pr.id) filter (where pr.points in (3,5,6,10))          desc,
             coalesce(sum(pr.points) filter (where c.kind = 'joker'), 0)  desc,
             pl.username                                                  asc
  )::integer                                                    as ordering
from league_entries le
join players pl on pl.id = le.player_id
left join matches m      on m.league_id = le.league_id
left join predictions pr on pr.match_id = m.id and pr.player_id = le.player_id
-- At most one chip per (match, player), so this cannot multiply rows.
left join chips c        on c.match_id  = pr.match_id
                        and c.player_id = pr.player_id
                        and c.kind      = 'joker'
group by le.league_id, le.player_id, pl.username;

grant select on standings to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Admin eligibility: the admin plays.
--
-- No constraint needed — players.is_admin never blocked entry. But recording it
-- here because it interacts with something the database CANNOT enforce:
--
-- The admin holds the Supabase service_role key, which bypasses RLS. Every
-- anti-cheat policy above is invisible to that key. So the admin can read
-- everyone's picks before lock, and now also competes for the prizes those
-- picks decide. The database cannot close this; only where the key lives can.
--
-- Practical mitigation: keep the service key OUT of anything the admin uses as
-- a player. It belongs in the Vercel sync job and cron only — never in a local
-- .env used for browsing, never in the browser. Then reading picks early takes
-- deliberate effort rather than being one click away.
-- -----------------------------------------------------------------------------

comment on column players.is_admin is
  'Admins may enter and win leagues (agreed 16 Aug 2026). They also hold the service key, which bypasses every RLS policy — keep that key out of any client the admin plays from.';


-- ###########################################################################
-- ## 0003_payouts_and_chat_publication.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0003 — tied prizes split, and picks published to chat at lock
--
-- 1. league_payouts(league_id) turns final standings into rupee amounts, pooling
--    and splitting the prize percentages across any tied rank group.
-- 2. Picks are published to the sideline chat the moment a match locks. This
--    leaks nothing: RLS already makes every pick public at lock_at, so the chat
--    post is a convenience, not a new disclosure.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. PAYOUTS
--
-- Prize percentages are of the TOTAL pot: 1st 50, 2nd 25, 3rd 10, admin 15.
-- A tied rank group occupies consecutive prize positions, so it pools those
-- positions' percentages and splits them equally:
--
--   two tie for 1st   -> (50 + 25) / 2 = 37.5% each, next player is 3rd on 10%
--   three tie for 1st -> (50 + 25 + 10) / 3 = 28.33% each, nobody else is paid
--   two tie for 2nd   -> 1st 50%, then (25 + 10) / 2 = 17.5% each
--   two tie for 3rd   -> 1st 50%, 2nd 25%, then 10 / 2 = 5% each
--
-- Only PAID entries count, both for the size of the pot and for who can be paid
-- from it. Mark everyone paid before a league starts, so the money ranking and
-- the public leaderboard agree.
--
-- Payouts are floored to whole rupees. The undistributed remainder is returned
-- as its own row rather than silently vanishing — with a three-way split of an
-- odd pot it is a rupee or two, and it should be visible, not quietly kept.
-- -----------------------------------------------------------------------------

create or replace function league_payouts(p_league_id bigint)
returns table (
  player_id uuid,
  username  text,
  rank      integer,
  points    integer,
  share_pc  numeric,
  payout    integer
)
language sql
stable
as $$
  with ps as (
    select first_pc, second_pc, third_pc, admin_pc from prize_split where id
  ),
  prize_positions as (
    select 1 as pos, (select first_pc  from ps) as pc
    union all select 2, (select second_pc from ps)
    union all select 3, (select third_pc  from ps)
  ),
  pot as (
    select l.entry_fee * (
             select count(*) from league_entries le
              where le.league_id = l.id and le.paid
           ) as total
      from leagues l
     where l.id = p_league_id
  ),
  -- Rank among PAID entries only, using the agreed tiebreak.
  paid_standings as (
    select s.player_id, s.username, s.points,
           rank() over (
             order by s.points desc, s.exact_scores desc,
                      s.correct_outcomes desc, s.joker_points desc
           )::integer as rank
      from standings s
      join league_entries le
        on le.league_id = s.league_id and le.player_id = s.player_id and le.paid
     where s.league_id = p_league_id
  ),
  groups as (
    select rank, count(*)::integer as n from paid_standings group by rank
  ),
  group_share as (
    select g.rank, g.n,
           coalesce((
             select sum(pp.pc) from prize_positions pp
              where pp.pos between g.rank and g.rank + g.n - 1
           ), 0)::numeric as pool_pc
      from groups g
  ),
  paid_out as (
    select psd.player_id, psd.username, psd.rank, psd.points,
           round(gs.pool_pc / gs.n, 4)                                as share_pc,
           floor((select total from pot) * gs.pool_pc / gs.n / 100)::integer as payout
      from paid_standings psd
      join group_share gs on gs.rank = psd.rank
  )
  select * from paid_out
  union all
  -- The admin cut plus whatever rounding left behind.
  select null::uuid, '(admin + rounding)', null::integer, null::integer,
         null::numeric,
         ((select total from pot) - coalesce((select sum(payout) from paid_out), 0))::integer
  order by rank nulls last, username;
$$;

comment on function league_payouts(bigint) is
  'Final rupee payouts for a league. Tied ranks pool their prize positions and split equally. Paid entries only. Floors to whole rupees; the remainder appears on the (admin + rounding) row.';

revoke execute on function league_payouts(bigint) from anon;

-- -----------------------------------------------------------------------------
-- 2. PUBLISHING PICKS TO CHAT AT LOCK
--
-- matches.chat_posted (from 0001) tracked the fixture announcement. Picks are a
-- separate post at a separate moment, so it gets its own timestamp rather than
-- being overloaded onto the same flag — the World Cup build's habit of reusing
-- one field for two meanings is what made its joker slots so hard to reason
-- about.
-- -----------------------------------------------------------------------------

alter table matches
  add column picks_published_at timestamptz;

comment on column matches.picks_published_at is
  'When this match''s picks were posted to the sideline chat. NULL = not yet posted. Set by the chat job, never by a player.';

-- What the chat job asks for: matches that have locked but whose picks have not
-- been posted yet. Postponed matches are excluded — their picks are moot.
create view chat_pending_picks
with (security_invoker = true) as
select m.id as match_id, m.league_id, m.gameweek,
       m.home, m.away, m.kickoff, m.lock_at,
       count(p.id)::integer as pick_count
  from matches m
  left join predictions p on p.match_id = m.id
 where m.lock_at <= now()
   and m.picks_published_at is null
   and m.status <> 'postponed'
 group by m.id, m.league_id, m.gameweek, m.home, m.away, m.kickoff, m.lock_at;

-- Every pick on a locked match, ready to format into a message. The lock_at
-- guard plus security_invoker means this can never reveal an unlocked pick,
-- even if it is queried by a player's own session.
create view match_picks
with (security_invoker = true) as
select m.id as match_id, m.league_id, m.gameweek,
       m.home, m.away, m.kickoff,
       pl.username,
       p.home_score, p.away_score,
       c.kind as chip,
       p.points
  from matches m
  join predictions p on p.match_id = m.id
  join players pl     on pl.id = p.player_id
  left join chips c   on c.match_id = m.id and c.player_id = p.player_id
 where m.lock_at <= now();

grant select on chat_pending_picks, match_picks to authenticated;

-- Players must never be able to mark something as published.
revoke all on matches from authenticated;
grant select on matches to authenticated;


-- ###########################################################################
-- ## 0004_sideline.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0004 — the Sideline
--
-- Ported from the World Cup build (src/pages/Sidelines.jsx, api/send-chat-message.js,
-- api/sync-results.js → postLockMessages). Same feature, same feel; three things
-- fixed on the way across, each noted at the point it matters.
--
-- One continuous feed for the whole group, spanning all six leagues. Banter
-- carries across the breaks, new joiners arrive in a live room, and break-time
-- chatter is organic write traffic — which partly restores the Supabase pause
-- protection we gave up when we dropped the bonus rounds.
-- =============================================================================

-- The World Cup stored the entire chat as ONE Firestore document
-- (chats/tournament) holding a `messages` array. Every new message re-delivered
-- the whole array to every connected client, and "load earlier" re-downloaded
-- all of it to slice client-side. That is a 1 MB ceiling and a lot of traffic.
-- Rows and an index instead.

create table sideline_messages (
  id         bigint generated always as identity primary key,
  kind       text not null default 'chat'
             check (kind in ('chat','reaction','picks','result','announcement','ceremony')),
  author_id  uuid   references players(id) on delete set null,   -- NULL = system ("baawa")
  body       text,
  reaction   text,                                               -- single emoji
  match_id   bigint references matches(id) on delete cascade,
  league_id  bigint references leagues(id) on delete set null,
  payload    jsonb,
  created_at timestamptz not null default now(),
  edited_at  timestamptz,
  deleted_at timestamptz,

  constraint sideline_shape check (
    case kind
      when 'chat'     then author_id is not null and body is not null and reaction is null
      when 'reaction' then author_id is not null and reaction is not null and body is null
      else                 author_id is null
    end
  ),
  -- Matches the World Cup's MAX_TEXT_LEN. System posts carry structured payload
  -- instead of text, so they need no length cap (see the note on overflow below).
  constraint sideline_body_len check (kind <> 'chat' or length(body) between 1 and 200)
);

create index sideline_created_idx on sideline_messages (created_at desc);
create index sideline_match_idx   on sideline_messages (match_id) where match_id is not null;
create index sideline_author_idx  on sideline_messages (author_id, created_at desc);

-- Structural backstop against double-posting, independent of any bookkeeping.
create unique index sideline_one_system_post_per_match
  on sideline_messages (match_id, kind)
  where match_id is not null and kind in ('picks','result');

-- The World Cup's matches.chatPosted meant exactly "picks have been posted", so
-- 0003's picks_published_at supersedes it. Two fields for one fact is how the
-- joker-slot bugs started; drop the older one.
alter table matches drop column chat_posted;

-- -----------------------------------------------------------------------------
-- Publishing locked picks
--
-- FIX 1 — self-healing instead of a time window. The World Cup version looked
-- for matches locking inside a 35-minute window around the cron tick, so a
-- missed or delayed run meant that match's sheet was never posted at all. This
-- asks "locked, and not yet posted", so a missed tick posts late rather than
-- never.
--
-- FIX 2 — no 2000-character ceiling. The World Cup built the sheet as one text
-- blob capped at MAX_SYSTEM_TEXT_LEN = 2000. One line per player at roughly
-- 20 characters means that cap is reached around 90 players — inside the stated
-- 100-player limit, at which point sheets would have silently failed to post.
-- Structured JSON has no such ceiling, and the frontend can re-render an old
-- message when the format changes.
--
-- Faithful to the original: every PAID entrant appears, including those who did
-- not pick (they show as "—"), sorted by username. Seeing who skipped is the
-- point of the sheet.
-- -----------------------------------------------------------------------------

create or replace function publish_locked_picks()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_posted integer := 0;
  r record;
  v_rows  jsonb;
begin
  for r in
    select m.id, m.league_id, m.gameweek, m.home, m.away, m.kickoff
      from matches m
     where m.lock_at <= now()
       and m.picks_published_at is null
       and m.status <> 'postponed'
     order by m.kickoff
  loop
    select coalesce(jsonb_agg(x order by x->>'username'), '[]'::jsonb)
      into v_rows
      from (
        select jsonb_build_object(
                 'username', pl.username,
                 'home',     p.home_score,   -- null = did not pick
                 'away',     p.away_score,
                 'chip',     c.kind
               ) as x
          from league_entries le
          join players pl on pl.id = le.player_id
          left join predictions p
            on p.match_id = r.id and p.player_id = le.player_id
          left join chips c
            on c.match_id = r.id and c.player_id = le.player_id
         where le.league_id = r.league_id
           and le.paid
      ) s;

    if jsonb_array_length(v_rows) > 0 then
      insert into sideline_messages (kind, match_id, league_id, payload)
      values ('picks', r.id, r.league_id,
              jsonb_build_object(
                'gameweek', r.gameweek,
                'home',     r.home,
                'away',     r.away,
                'kickoff',  r.kickoff,
                'picks',    v_rows
              ))
      on conflict do nothing;
      v_posted := v_posted + 1;
    end if;

    update matches set picks_published_at = now() where id = r.id;
  end loop;

  return v_posted;
end;
$$;

comment on function publish_locked_picks() is
  'Posts every newly-locked match''s pick sheet to the Sideline. Idempotent — safe on every cron tick, and self-healing if a tick is missed. Discloses nothing new: RLS already makes picks public at lock_at.';

-- -----------------------------------------------------------------------------
-- RLS
--
-- FIX 3 — the rate limit is now server side. The World Cup enforced its 3-second
-- cooldown in React state only (RATE_LIMIT_MS in Sidelines.jsx), so anyone could
-- POST straight to /api/send-chat-message and flood the feed. It lives in the
-- policy now, where the client cannot reach it.
-- -----------------------------------------------------------------------------

alter table sideline_messages enable row level security;

create policy sideline_read on sideline_messages
  for select to authenticated using (true);

-- Post as yourself, human kinds only, at most one message every 3 seconds.
-- System kinds are the server's alone — this is what stops a player faking a
-- pick sheet or a result announcement.
create policy sideline_insert_own on sideline_messages
  for insert to authenticated
  with check (
    author_id = auth.uid()
    and kind in ('chat','reaction')
    and not exists (
      select 1 from sideline_messages sm
       where sm.author_id  = auth.uid()
         and sm.created_at > now() - interval '3 seconds'
    )
  );

create policy sideline_update_own on sideline_messages
  for update to authenticated
  using      (author_id = auth.uid() and kind in ('chat','reaction'))
  with check (author_id = auth.uid() and kind in ('chat','reaction'));

revoke all on sideline_messages from authenticated;
grant select on sideline_messages to authenticated;
grant insert (kind, author_id, body, reaction) on sideline_messages to authenticated;
grant update (body, edited_at, deleted_at)     on sideline_messages to authenticated;

revoke execute on function publish_locked_picks() from authenticated, anon, public;

-- -----------------------------------------------------------------------------
-- Realtime
--
-- Firestore's onSnapshot handed you a whole result set every time. Supabase
-- gives you a change stream you fold into local state yourself, so:
--   * fetch recent history once on mount, then append from the stream — do not
--     expect a re-delivered array
--   * a dropped socket means missed events; on reconnect, refetch anything with
--     an id greater than the newest you hold rather than assuming continuity
--
-- And the World Cup landmine restated, because it bit here before: a transient
-- empty payload is NOT proof the user was deleted. Never destroy a session on
-- one bad snapshot.
-- -----------------------------------------------------------------------------

alter table sideline_messages replica identity full;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    execute 'alter publication supabase_realtime add table sideline_messages';
  end if;
end;
$$;


-- ###########################################################################
-- ## 0005_sync.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0005 — fixture sync
--
-- The API route fetches from football-data.org and hands the whole fixture list
-- to sync_matches() as JSON. Everything else — which league a gameweek belongs
-- to, what counts as finished, when to rescore — happens here, next to the
-- schema, rather than in a serverless function nobody re-reads.
--
-- ON THE WORLD CUP'S 90-MINUTE / ESPN FALLBACK: not ported, deliberately.
-- That code exists because football-data.org leaves `regularTime` null for hours
-- after an EXTRA-TIME match, so the naive fallback to `fullTime` silently scored
-- knockouts on the after-extra-time result (it got two R32 matches wrong). It is
-- gated on KNOCKOUT_MATCHDAYS = R32/R16/QF/SF/3RD/Final.
-- The Premier League has no extra time and no penalties. Every match ends at 90
-- minutes, `regularTime` and `fullTime` never disagree, and that gate can never
-- open. Porting it would mean carrying ~100 lines of subtle code that cannot
-- execute and cannot be exercised by any test. The ±1-day ESPN date-window
-- insight is preserved as a comment in the API route, since it still applies to
-- any date-keyed ESPN query.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Map football-data.org's status vocabulary onto ours.
-- SCHEDULED / TIMED -> scheduled, IN_PLAY / PAUSED -> live,
-- FINISHED -> finished, POSTPONED / SUSPENDED / CANCELLED -> postponed.
-- -----------------------------------------------------------------------------

create or replace function map_feed_status(p_status text)
returns text
language sql
immutable
as $$
  select case upper(coalesce(p_status,''))
    when 'IN_PLAY'   then 'live'
    when 'PAUSED'    then 'live'
    when 'FINISHED'  then 'finished'
    when 'POSTPONED' then 'postponed'
    when 'SUSPENDED' then 'postponed'
    when 'CANCELLED' then 'postponed'
    when 'CANCELED'  then 'postponed'
    else 'scheduled'
  end;
$$;

-- -----------------------------------------------------------------------------
-- sync_matches(jsonb) — idempotent upsert of the whole fixture list.
--
-- Expects an array of:
--   { external_id, gameweek, home, away, home_logo, away_logo,
--     kickoff (ISO), home_score, away_score, status }
--
-- Two deliberate choices:
--   * kickoff is ALWAYS taken from the feed. Fixtures are currently sitting at
--     provisional Saturday-15:00 slots and TV selection will move them; a sync
--     that only inserted new rows would leave every moved match at the wrong
--     time, and lock_at with it.
--   * scores are COALESCEd, never overwritten with null. A feed that has not
--     caught up yet must not wipe a score, and a manual correction survives
--     until the feed carries a real value of its own.
-- -----------------------------------------------------------------------------

create or replace function sync_matches(p_matches jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  -- CTEs throughout rather than temp tables: sync_matches() can be called more
  -- than once inside a single transaction, and a temp table with ON COMMIT DROP
  -- survives until the transaction ends, so the second call would collide.
  with incoming as (
    select
      x->>'external_id'                    as external_id,
      (x->>'gameweek')::integer            as gameweek,
      x->>'home'                           as home,
      x->>'away'                           as away,
      nullif(x->>'home_logo','')           as home_logo,
      nullif(x->>'away_logo','')           as away_logo,
      (x->>'kickoff')::timestamptz         as kickoff,
      nullif(x->>'home_score','')::integer as home_score,
      nullif(x->>'away_score','')::integer as away_score,
      map_feed_status(x->>'status')        as status
    from jsonb_array_elements(p_matches) x
    where x->>'external_id' is not null
      and x->>'gameweek'    is not null
      and x->>'kickoff'     is not null
  ),
  resolved as (
    select i.*, l.id as league_id
      from incoming i
      join leagues l on i.gameweek between l.first_gw and l.last_gw
  ),
  ins as (
    insert into matches as m
      (league_id, external_id, gameweek, home, away,
       home_logo, away_logo, kickoff, home_score, away_score, status)
    select league_id, external_id, gameweek, home, away,
           home_logo, away_logo, kickoff, home_score, away_score, status
      from resolved
    on conflict (external_id) do update set
      league_id  = excluded.league_id,
      gameweek   = excluded.gameweek,
      home       = excluded.home,
      away       = excluded.away,
      home_logo  = coalesce(excluded.home_logo,  m.home_logo),
      away_logo  = coalesce(excluded.away_logo,  m.away_logo),
      kickoff    = excluded.kickoff,
      home_score = coalesce(excluded.home_score, m.home_score),
      away_score = coalesce(excluded.away_score, m.away_score),
      status     = excluded.status
    returning (xmax = 0) as was_insert
  ),
  agg as (
    select count(*)                                as applied,
           count(*) filter (where was_insert)      as inserted,
           count(*) filter (where not was_insert)  as updated
      from ins
  )
  select jsonb_build_object(
           'received', (select count(*) from incoming),
           'applied',  agg.applied,
           'inserted', agg.inserted,
           'updated',  agg.updated,
           -- A fixture whose gameweek falls outside every league range. Should
           -- be zero; if not, a league's first_gw/last_gw is wrong.
           'unmatched_gameweek', (select count(*) from incoming) - agg.applied
         )
    into v_result
    from agg;

  return v_result;
end;
$$;

-- -----------------------------------------------------------------------------
-- Refresh the cached league windows from the real fixture list.
-- leagues.starts_at doubles as the entry deadline, so this must run after every
-- sync — a fixture moved earlier moves the deadline with it.
-- -----------------------------------------------------------------------------

create or replace function refresh_league_windows()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare v_rows integer;
begin
  update leagues l
     set starts_at = w.first_kick,
         ends_at   = w.last_kick
    from (
      select league_id, min(kickoff) as first_kick, max(kickoff) as last_kick
        from matches group by league_id
    ) w
   where w.league_id = l.id
     and (l.starts_at is distinct from w.first_kick
       or l.ends_at   is distinct from w.last_kick);
  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;

-- -----------------------------------------------------------------------------
-- sync_all(jsonb) — the whole cron tick in one call.
--
-- Note what is NOT here: any "did anything change" gate. The World Cup skipped
-- scoring unless a match row had changed, so manual corrections never
-- propagated and needed a separate force-rescore endpoint. recalculate_scores()
-- is idempotent, so it simply runs every time.
-- -----------------------------------------------------------------------------

create or replace function sync_all(p_matches jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sync    jsonb;
  v_windows integer;
  v_scored  integer := 0;
  v_posted  integer;
  l         record;
begin
  v_sync    := sync_matches(p_matches);
  v_windows := refresh_league_windows();

  for l in select id from leagues loop
    v_scored := v_scored + recalculate_scores(l.id);
  end loop;

  v_posted := publish_locked_picks();

  update leagues set status = 'active'
   where status in ('upcoming','open') and starts_at <= now();
  update leagues set status = 'complete'
   where status = 'active'
     and not exists (
       select 1 from matches m
        where m.league_id = leagues.id and m.status <> 'finished'
     );

  return v_sync
      || jsonb_build_object(
           'league_windows_refreshed', v_windows,
           'predictions_rescored',     v_scored,
           'pick_sheets_posted',       v_posted
         );
end;
$$;

revoke execute on function sync_matches(jsonb), sync_all(jsonb),
                          refresh_league_windows()
  from authenticated, anon, public;


-- ###########################################################################
-- ## 0006_players_and_auth.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0006 — player profiles and username handling
--
-- Carries the World Cup's `users` fields across and closes two holes found in it:
--
--   1. USERNAME UNIQUENESS WAS ADVISORY. Signup.jsx queried `usernameLower` and
--      then wrote if the query came back empty — a read-then-write race with no
--      constraint behind it. Two people signing up at once could both pass.
--      0001's `unique` was also case-SENSITIVE, so "Flea" and "flea" would both
--      have been allowed. Fixed with a unique index on lower(username).
--
--   2. PINS WERE STORED IN PLAINTEXT. `addDoc(users, { ..., pin, ... })` wrote
--      the six digits as-is, readable by anyone who could read the collection,
--      and AdminPanel could see them. Under Supabase Auth the PIN is the
--      password: bcrypt-hashed in auth.users, never readable by anyone,
--      including the admin. PIN reset becomes a password reset.
-- =============================================================================

-- Profile fields, matching the World Cup's users collection.
alter table players
  add column full_name          text,
  add column tagline            text,
  add column profile_background text;

alter table players
  add constraint full_name_format check (
    full_name is null
    or (length(full_name) between 2 and 50 and full_name ~ '^[A-Za-z '' -]+$')
  );

alter table players
  add constraint tagline_len check (tagline is null or length(tagline) <= 120);

-- Case-insensitive uniqueness, enforced by the database rather than by a query.
alter table players drop constraint if exists players_username_key;
create unique index players_username_lower_key on players (lower(username));

-- -----------------------------------------------------------------------------
-- Signup: mirror the new auth user into players.
--
-- This runs AFTER INSERT on auth.users inside the same transaction, so a
-- rejected username rolls the auth user back too — no orphaned login with no
-- player row. The friendly message is what the signup form should display.
-- -----------------------------------------------------------------------------

create or replace function handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  insert into public.players (id, username, full_name)
  values (
    new.id,
    new.raw_user_meta_data->>'username',
    nullif(new.raw_user_meta_data->>'full_name','')
  );
  return new;
exception
  when unique_violation then
    raise exception 'That username is already taken.' using errcode = '23505';
  when check_violation then
    raise exception 'That username or name is not allowed.' using errcode = '23514';
end;
$$;

-- -----------------------------------------------------------------------------
-- Availability check for the signup form.
--
-- Needed by ANON: at signup time there is no session yet, so the players table
-- is unreadable. SECURITY DEFINER exposes exactly one bit — "is this name free"
-- — rather than opening the table. It cannot be used to list usernames, only to
-- test one at a time, which is the same information a failed signup would give.
-- -----------------------------------------------------------------------------

create or replace function username_available(p_username text)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select p_username ~ '^[A-Za-z0-9_]{3,20}$'
     and not exists (
       select 1 from players where lower(username) = lower(trim(p_username))
     );
$$;

grant execute on function username_available(text) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- Public profile view — what a player may see about anyone else.
-- Deliberately excludes is_admin and anything auth-related.
-- -----------------------------------------------------------------------------

create view player_profiles
with (security_invoker = true) as
select id, username, full_name, tagline, profile_background, created_at
  from players;

grant select on player_profiles to authenticated;

-- -----------------------------------------------------------------------------
-- Historic results per player — the "long arc" the handoff doc wanted instead of
-- a live cross-league season table. One query, complete leagues only.
-- -----------------------------------------------------------------------------

create view player_history
with (security_invoker = true) as
select s.player_id,
       s.username,
       l.id       as league_id,
       l.slug,
       l.name     as league_name,
       l.sequence,
       s.points,
       s.rank,
       s.exact_scores,
       s.correct_outcomes,
       l.ends_at
  from standings s
  join leagues l on l.id = s.league_id
 where l.status = 'complete';

grant select on player_history to authenticated;


-- ###########################################################################
-- ## 0007_upsert_grants.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0007 — make the column grants compatible with upserts
--
-- THE BUG: saving a prediction failed with "permission denied for table
-- predictions" (SQLSTATE 42501) whenever the row already existed.
--
-- PostgREST implements upsert as INSERT ... ON CONFLICT DO UPDATE, and the
-- generated UPDATE assigns EVERY column present in the request payload — not
-- just the ones that changed. So saving {match_id, player_id, home_score,
-- away_score} needs UPDATE privilege on all four, while 0001 granted it on
-- (home_score, away_score) only. The INSERT path worked, which is why the first
-- save on a match succeeded and every edit after it failed.
--
-- `chips` had the identical problem: placing a chip for the first time inserted
-- fine, but MOVING it — the whole point of the mechanic — would have been
-- refused, because only (match_id) was granted for UPDATE.
--
-- WHY WIDENING THE GRANT IS SAFE. Column grants say which columns may be
-- written; the RLS policies still say which rows, and to what. On predictions:
--   USING      (old row) — must already be yours, on a match that has not locked
--   WITH CHECK (new row) — must still be yours, on a match that has not locked
-- So the worst a player can do with UPDATE on match_id is move their own
-- prediction between two matches that are both still open, which they could
-- already achieve by editing the other match directly. player_id cannot be
-- reassigned to anyone else — WITH CHECK forbids it. And `points` is still not
-- granted to anyone, so it remains writable only by recalculate_scores().
-- =============================================================================

grant update (match_id, player_id, home_score, away_score)
  on predictions to authenticated;

grant update (league_id, player_id, gameweek, kind, match_id)
  on chips to authenticated;

-- Belt and braces: prove `points` is still unwritable by players. If a future
-- migration ever grants it by accident, this comment is the reminder that the
-- whole anti-cheat story depends on it.
comment on column predictions.points is
  'Written ONLY by recalculate_scores(). Never granted to the authenticated role — a player who could write this could set their own score.';


-- ###########################################################################
-- ## 0008_admin_and_sideline_reads.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0008 — admin capabilities, and the reads the remaining pages need
--
-- Admin actions go through RLS rather than a privileged API route. That keeps
-- the service_role key confined to the cron job: an admin browsing the site uses
-- the same anon key as everyone else, and the database decides what they may do.
-- If the admin's browser held the service key instead, every anti-cheat policy
-- in the schema would be void for the one person who most needs to be above
-- suspicion.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- is_admin()
--
-- SECURITY DEFINER on purpose. A policy on `players` that queried `players` to
-- find out whether you are an admin would recurse infinitely; reading it through
-- a definer function breaks the cycle.
-- -----------------------------------------------------------------------------

create or replace function is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select p.is_admin from players p where p.id = auth.uid()), false);
$$;

grant execute on function is_admin() to authenticated;

-- -----------------------------------------------------------------------------
-- Correcting results.
--
-- The feed is right almost always; "almost" is why this exists. A corrected
-- score propagates on the next recalculate_scores() with no gate to fight —
-- the World Cup needed a separate force-rescore endpoint for exactly this.
-- -----------------------------------------------------------------------------

create policy matches_admin_update on matches
  for update to authenticated
  using (is_admin()) with check (is_admin());

grant update (home_score, away_score, status) on matches to authenticated;

-- -----------------------------------------------------------------------------
-- Marking entries paid, and setting up a league.
-- -----------------------------------------------------------------------------

create policy entries_admin_update on league_entries
  for update to authenticated
  using (is_admin()) with check (is_admin());

grant update (paid) on league_entries to authenticated;

create policy leagues_admin_update on leagues
  for update to authenticated
  using (is_admin()) with check (is_admin());

grant update (name, entry_fee, status) on leagues to authenticated;

-- Admins may fix another player's username or name.
create policy players_admin_update on players
  for update to authenticated
  using (is_admin()) with check (is_admin());

-- NOTE THE OMISSION: is_admin is NOT granted here.
--
-- 0001 already gives every player `players_update_own` — the right to update
-- their own row. Adding is_admin to this column grant would combine with that
-- policy to let ANY player run `update players set is_admin = true where
-- id = auth.uid()` and promote themselves. RLS would wave it through, because
-- it really is their own row. Column grants and row policies have to be read
-- together, and here the two are individually reasonable and jointly a hole.
--
-- Promotion therefore goes through a function with its own check, below.
grant update (username, full_name) on players to authenticated;

create or replace function admin_set_admin(p_player_id uuid, p_is_admin boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    raise exception 'Admins only.' using errcode = '42501';
  end if;
  -- Refuse to remove the last admin; locking yourself out of your own league
  -- would mean a trip to the SQL editor to get back in.
  if p_is_admin = false
     and (select count(*) from players where is_admin) <= 1
     and (select is_admin from players where id = p_player_id) then
    raise exception 'That is the only admin left.' using errcode = '23514';
  end if;
  update players set is_admin = p_is_admin where id = p_player_id;
end;
$$;

grant execute on function admin_set_admin(uuid, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- Rescoring on demand.
--
-- A separate wrapper rather than granting recalculate_scores() directly: that
-- function is also called by sync_all() under the service role, where
-- auth.uid() is NULL, so an is_admin() check inside it would break the cron.
-- -----------------------------------------------------------------------------

create or replace function admin_rescore(p_league_id bigint)
returns integer
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    raise exception 'Admins only.' using errcode = '42501';
  end if;
  return recalculate_scores(p_league_id);
end;
$$;

grant execute on function admin_rescore(bigint) to authenticated;

create or replace function admin_publish_picks()
returns integer
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    raise exception 'Admins only.' using errcode = '42501';
  end if;
  return publish_locked_picks();
end;
$$;

grant execute on function admin_publish_picks() to authenticated;

-- -----------------------------------------------------------------------------
-- Who has picked, and who hasn't.
--
-- Counts only — never scorelines — so this cannot be used to peek at an unlocked
-- pick. Restricted to your own row unless you are an admin, so it drives both
-- the "picks left" nudge and the admin's chase-up list from one place.
-- -----------------------------------------------------------------------------

create view pick_status as
select le.league_id,
       m.gameweek,
       pl.id       as player_id,
       pl.username,
       count(m.id)::integer                  as matches,
       count(p.id)::integer                  as picks_made,
       (count(m.id) - count(p.id))::integer  as picks_left
  from league_entries le
  join players pl   on pl.id = le.player_id
  join matches m    on m.league_id = le.league_id
  left join predictions p
         on p.match_id = m.id and p.player_id = le.player_id
 where is_admin() or pl.id = auth.uid()
 group by le.league_id, m.gameweek, pl.id, pl.username;

grant select on pick_status to authenticated;

-- -----------------------------------------------------------------------------
-- The Sideline needs author usernames alongside each message. Joining players
-- from the client would work, but this keeps it to one request and one shape.
-- -----------------------------------------------------------------------------

create view sideline_feed
with (security_invoker = true) as
select sm.id, sm.kind, sm.author_id, pl.username as author_name,
       sm.body, sm.reaction, sm.match_id, sm.league_id, sm.payload,
       sm.created_at, sm.edited_at, sm.deleted_at
  from sideline_messages sm
  left join players pl on pl.id = sm.author_id;

grant select on sideline_feed to authenticated;


-- ###########################################################################
-- ## 0009_profile_fields_and_login_lookup.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0009 — editable profile, and decoupling login from the username
--
-- Two things, and the second one is a latent bug rather than a feature.
--
-- 1. Players can edit their tagline (the battle cry) and profile background.
--    0006 added the columns; nothing was ever granted to write them.
--
-- 2. LOGIN NO LONGER DEPENDS ON THE CURRENT USERNAME.
--
--    Sign-in was mapping username -> username@bpl.internal and handing that to
--    Supabase Auth. That works right up until someone changes their username:
--    the players row updates, the auth email does not, and they can never log in
--    again — with an error saying "wrong username or PIN", which is the least
--    helpful possible description of what happened.
--
--    Rather than keep the two in sync on every rename (two writes, no
--    transaction across auth and public, and a broken account if the second
--    fails), sign-in now looks the address up. The username becomes a display
--    handle that can change freely, and the email stays whatever it was at
--    signup — permanently, invisibly, and with nothing to keep in step.
-- =============================================================================

grant update (tagline, profile_background) on players to authenticated;

-- -----------------------------------------------------------------------------
-- login_email(username) — resolve a username to the address to authenticate with.
--
-- Callable by anon, because at the login screen there is no session yet.
-- SECURITY DEFINER so it can read auth.users, which is otherwise unreadable.
--
-- What this discloses: whether a username exists, and a synthetic address that
-- was always derivable from the username anyway. It reveals nothing about the
-- PIN, and it is the same information a failed login already leaks. Returning
-- NULL for an unknown username is deliberate — the caller then produces the
-- same "wrong username or PIN" as a bad password, so this cannot be used to
-- enumerate accounts any more precisely than the login form already allows.
-- -----------------------------------------------------------------------------

create or replace function login_email(p_username text)
returns text
language sql
stable
security definer
set search_path = public, auth
as $$
  select u.email
    from players p
    join auth.users u on u.id = p.id
   where lower(p.username) = lower(trim(p_username));
$$;

grant execute on function login_email(text) to anon, authenticated;

comment on function login_email(text) is
  'Resolves a username to its auth email so sign-in survives a username change. Returns NULL if unknown — callers must report that identically to a wrong PIN.';


-- ###########################################################################
-- ## 0010_stats_cache_and_settings.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0010 — match stats cache, and league settings
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Cached ESPN match stats.
--
-- Fetched by the browser (ESPN serves these open for public embeds) and written
-- here so the second person to open a match doesn't hit ESPN again. Insert is
-- allowed to any player, but ONLY for a match that has actually finished — so
-- the cache cannot be primed with junk for a game that hasn't been played.
--
-- There is no update policy: a row is written once. If ESPN corrects something,
-- an admin deletes the row and it refetches.
-- -----------------------------------------------------------------------------

create table match_stats (
  match_id      bigint primary key references matches(id) on delete cascade,
  espn_event_id text,
  payload       jsonb not null,
  fetched_at    timestamptz not null default now()
);

alter table match_stats enable row level security;

create policy match_stats_read on match_stats
  for select to authenticated using (true);

create policy match_stats_insert on match_stats
  for insert to authenticated
  with check (exists (
    select 1 from matches m where m.id = match_id and m.status = 'finished'
  ));

create policy match_stats_admin_delete on match_stats
  for delete to authenticated using (is_admin());

revoke all on match_stats from authenticated;
grant select, delete on match_stats to authenticated;
grant insert (match_id, espn_event_id, payload) on match_stats to authenticated;

-- -----------------------------------------------------------------------------
-- Settings — one row, admin-editable. Currently just the payment details, which
-- were hardcoded in the World Cup build and therefore needed a deploy to change.
-- -----------------------------------------------------------------------------

create table settings (
  id           boolean primary key default true check (id),
  upi_id       text,
  upi_name     text,
  payment_note text
);
insert into settings default values;

alter table settings enable row level security;

create policy settings_read on settings
  for select to authenticated using (true);

create policy settings_admin_update on settings
  for update to authenticated
  using (is_admin()) with check (is_admin());

revoke all on settings from authenticated;
grant select on settings to authenticated;
grant update (upi_id, upi_name, payment_note) on settings to authenticated;


-- ###########################################################################
-- ## 0011_payment_gate_and_names.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0011 — payment gate, and full names on the leaderboard
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Full name on the standings view, for the small line under each username.
-- -----------------------------------------------------------------------------

drop view if exists standings cascade;

create view standings as
select
  le.league_id,
  le.player_id,
  pl.username,
  pl.full_name,
  coalesce(sum(pr.points), 0)::integer                          as points,
  count(pr.id) filter (where pr.points in (5,10))::integer      as exact_scores,
  count(pr.id) filter (where pr.points in (3,5,6,10))::integer  as correct_outcomes,
  coalesce(sum(pr.points) filter (where c.kind = 'joker'), 0)::integer as joker_points,
  count(pr.id) filter (where pr.points = 2)::integer            as wildcard_saves,
  count(pr.id)::integer                                         as picks_made,
  rank() over (
    partition by le.league_id
    order by coalesce(sum(pr.points), 0)                                 desc,
             count(pr.id) filter (where pr.points in (5,10))             desc,
             count(pr.id) filter (where pr.points in (3,5,6,10))         desc,
             coalesce(sum(pr.points) filter (where c.kind = 'joker'), 0) desc
  )::integer                                                    as rank,
  row_number() over (
    partition by le.league_id
    order by coalesce(sum(pr.points), 0)                                 desc,
             count(pr.id) filter (where pr.points in (5,10))             desc,
             count(pr.id) filter (where pr.points in (3,5,6,10))         desc,
             coalesce(sum(pr.points) filter (where c.kind = 'joker'), 0) desc,
             pl.username                                                 asc
  )::integer                                                    as ordering
from league_entries le
join players pl on pl.id = le.player_id
left join matches m      on m.league_id = le.league_id
left join predictions pr on pr.match_id = m.id and pr.player_id = le.player_id
left join chips c        on c.match_id  = pr.match_id
                        and c.player_id = pr.player_id
                        and c.kind      = 'joker'
group by le.league_id, le.player_id, pl.username, pl.full_name;

grant select on standings to authenticated;

-- `player_history` was dropped by the CASCADE above; rebuild it unchanged.
create view player_history
with (security_invoker = true) as
select s.player_id, s.username,
       l.id as league_id, l.slug, l.name as league_name, l.sequence,
       s.points, s.rank, s.exact_scores, s.correct_outcomes, l.ends_at
  from standings s
  join leagues l on l.id = s.league_id
 where l.status = 'complete';

grant select on player_history to authenticated;

-- -----------------------------------------------------------------------------
-- 2. THE PAYMENT GATE
--
-- Enforced here as well as in the UI. A gate that lives only in React is a
-- suggestion: anyone with devtools could still POST a prediction, and since only
-- paid entries compete for the pot, an unpaid player quietly accruing points
-- would be a genuine dispute rather than a cosmetic bug.
--
-- Note what is NOT gated: JOINING a league, and READING. You must be able to
-- enter and see the leaderboard and rules before you have paid — otherwise
-- there is nothing to pay for. What is gated is everything that affects the
-- competition: predictions, chips, and posting to the Sideline.
--
-- OPERATIONAL CONSEQUENCE, worth being clear about: a player cannot pick until
-- an admin ticks them as paid. If someone hands over cash on a Friday and is not
-- marked until Saturday, they have missed that gameweek. Mark people promptly.
-- -----------------------------------------------------------------------------

create or replace function has_paid_entry()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from league_entries le
     where le.player_id = auth.uid() and le.paid
  );
$$;

grant execute on function has_paid_entry() to authenticated;

-- Predictions: must be a PAID entrant of that league.
drop policy predictions_insert_own on predictions;
create policy predictions_insert_own on predictions
  for insert to authenticated
  with check (
    player_id = auth.uid()
    and exists (
      select 1
        from matches m
        join league_entries le
          on le.league_id = m.league_id and le.player_id = auth.uid()
       where m.id = match_id
         and m.lock_at > now()
         and le.paid
    )
  );

drop policy predictions_update_own on predictions;
create policy predictions_update_own on predictions
  for update to authenticated
  using (
    player_id = auth.uid()
    and exists (select 1 from matches m where m.id = match_id and m.lock_at > now())
  )
  with check (
    player_id = auth.uid()
    and exists (
      select 1
        from matches m
        join league_entries le
          on le.league_id = m.league_id and le.player_id = auth.uid()
       where m.id = match_id
         and m.lock_at > now()
         and le.paid
    )
  );

-- Chips: same rule on placing and moving. The USING clause is deliberately left
-- ungated so that someone whose payment is reversed can still REMOVE a chip they
-- already placed — being un-paid should not trap you with a chip you cannot lift.
drop policy chips_write_own on chips;
create policy chips_write_own on chips
  for all to authenticated
  using (
    player_id = auth.uid()
    and exists (select 1 from matches m where m.id = match_id and m.lock_at > now())
  )
  with check (
    player_id = auth.uid()
    and exists (
      select 1
        from matches m
        join league_entries le
          on le.league_id = m.league_id and le.player_id = auth.uid()
       where m.id = match_id
         and m.lock_at > now()
         and le.paid
    )
  );

-- The Sideline is part of the competition's social life, so it is behind the
-- gate too. Reading stays open.
drop policy sideline_insert_own on sideline_messages;
create policy sideline_insert_own on sideline_messages
  for insert to authenticated
  with check (
    author_id = auth.uid()
    and kind in ('chat','reaction')
    and has_paid_entry()
    and not exists (
      select 1 from sideline_messages sm
       where sm.author_id  = auth.uid()
         and sm.created_at > now() - interval '3 seconds'
    )
  );


-- ###########################################################################
-- ## 0012_espn_score_fallback.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0012 — ESPN score fallback
--
-- football-data.org is the only source of results, so an outage on a Saturday
-- evening means a leaderboard that quietly stops moving. This adds ESPN as a
-- second source for SCORES ONLY.
--
-- Why scores only, never fixtures: ESPN's event ids have nothing to do with
-- football-data's, so `matches.external_id` cannot line them up. One source
-- stays authoritative for what the fixtures ARE; the other can fill in what
-- happened in them.
--
-- ADDITIVE ONLY: it fills a score where we have none. It will not overwrite an
-- existing one, so an admin's manual correction cannot be clobbered by a
-- fallback that only runs when the primary feed is already misbehaving.
-- =============================================================================

create or replace function norm_team(p_name text)
returns text language sql immutable as $$
  select regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]', '', 'g');
$$;

-- -----------------------------------------------------------------------------
-- Club aliases.
--
-- The obvious approach — normalise both names and check whether one contains the
-- other — looks fine until it meets the actual data. football-data says "Spurs",
-- ESPN says "Tottenham Hotspur": no shared substring, no shared word, no
-- trigram overlap worth the name. Same for Man City / Manchester City and
-- Wolves / Wolverhampton Wanderers. There is no clever string function that
-- bridges those, so this is a lookup table, which is the honest shape for it.
--
-- Anything not listed still works by containment, which handles the easy cases
-- (Brighton ⊂ Brighton & Hove Albion, Leicester ⊂ Leicester City).
-- -----------------------------------------------------------------------------

create table team_aliases (
  alias     text primary key,   -- normalised, as any feed might write it
  canonical text not null       -- normalised canonical key
);

insert into team_aliases (alias, canonical) values
  ('spurs','tottenham'), ('tottenhamhotspur','tottenham'), ('tottenham','tottenham'),
  ('mancity','manchestercity'), ('manchestercity','manchestercity'),
  ('manutd','manchesterunited'), ('manunited','manchesterunited'),
  ('manchesterunited','manchesterunited'),
  ('wolves','wolverhampton'), ('wolverhamptonwanderers','wolverhampton'),
  ('nottmforest','nottinghamforest'), ('nottinghamforest','nottinghamforest'),
  ('forest','nottinghamforest'),
  ('afcbournemouth','bournemouth'), ('bournemouth','bournemouth'),
  ('brightonhillalbion','brighton'), ('brightonhovealbion','brighton'), ('brighton','brighton'),
  ('westham','westham'), ('westhamunited','westham'),
  ('newcastle','newcastle'), ('newcastleunited','newcastle'),
  ('leeds','leeds'), ('leedsunited','leeds'),
  ('sheffieldutd','sheffieldunited'), ('sheffieldunited','sheffieldunited'),
  ('palace','crystalpalace'), ('crystalpalace','crystalpalace'),
  ('wba','westbromwichalbion'), ('westbrom','westbromwichalbion');

alter table team_aliases enable row level security;
create policy team_aliases_read on team_aliases for select to authenticated using (true);
create policy team_aliases_admin on team_aliases for all to authenticated
  using (is_admin()) with check (is_admin());
grant select on team_aliases to authenticated;
grant insert, update, delete on team_aliases to authenticated;

create or replace function canon_team(p_name text)
returns text language sql stable as $$
  select coalesce(
    (select a.canonical from team_aliases a where a.alias = norm_team(p_name)),
    norm_team(p_name)
  );
$$;

/** Same club? Canonical match first, then containment for the easy cases. */
create or replace function team_matches(a text, b text)
returns boolean language sql stable as $$
  select length(norm_team(a)) >= 3
     and length(norm_team(b)) >= 3
     and (canon_team(a) = canon_team(b)
       or position(canon_team(a) in canon_team(b)) > 0
       or position(canon_team(b) in canon_team(a)) > 0);
$$;

-- -----------------------------------------------------------------------------
-- The fallback itself.
--
-- Matched by team name inside a ±3-day window rather than by exact kickoff: if
-- football-data is down our stored kickoff may already be stale, and two clubs
-- meet twice a season months apart, so name plus a few days is unambiguous.
-- Anything that cannot be matched is COUNTED and returned, not silently dropped
-- — an unmatched club is a missing alias, and you want to know.
-- -----------------------------------------------------------------------------

create or replace function sync_espn_scores(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_result jsonb;
begin
  with incoming as (
    select nullif(x->>'home','')                as home,
           nullif(x->>'away','')                as away,
           (x->>'kickoff')::timestamptz         as kickoff,
           nullif(x->>'home_score','')::integer as home_score,
           nullif(x->>'away_score','')::integer as away_score,
           map_feed_status(x->>'status')        as status
      from jsonb_array_elements(p_rows) x
     where x->>'kickoff' is not null
  ),
  usable as (
    select * from incoming
     where home_score is not null and away_score is not null and status = 'finished'
  ),
  pairs as (
    select u.home, u.away, m.id, u.home_score, u.away_score, m.home_score as existing,
           abs(extract(epoch from (m.kickoff - u.kickoff))) as gap
      from usable u
      join matches m
        on abs(extract(epoch from (m.kickoff - u.kickoff))) < 259200   -- ±3 days
       and team_matches(u.home, m.home)
       and team_matches(u.away, m.away)
  ),
  best as (
    select distinct on (id) id, home_score, away_score, existing from pairs order by id, gap
  ),
  upd as (
    update matches m
       set home_score = b.home_score, away_score = b.away_score, status = 'finished'
      from best b
     where m.id = b.id and b.existing is null      -- additive only
    returning 1
  )
  select jsonb_build_object(
           'received',  (select count(*) from incoming),
           'finished',  (select count(*) from usable),
           'filled_in', (select count(*) from upd),
           -- finished results we could not tie to a fixture: almost always a
           -- club naming variant that needs adding to team_aliases.
           'unmatched', (select count(*) from usable u
                          where not exists (select 1 from pairs p
                                             where p.home = u.home and p.away = u.away))
         ) into v_result;
  return v_result;
end;
$$;

comment on function sync_espn_scores(jsonb) is
  'Fallback results source for when football-data.org is unavailable. Fills missing scores only — never creates fixtures, never overwrites an existing score. An unmatched count above zero means a club name needs adding to team_aliases.';

revoke execute on function sync_espn_scores(jsonb) from authenticated, anon, public;


-- ###########################################################################
-- ## 0013_announcements.sql
-- ###########################################################################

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


-- ###########################################################################
-- ## 0014_roster_and_removal.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0014 — the admin roster, entry creation, and guarded removal
--
-- ── The deadlock this fixes ─────────────────────────────────────────────────
--
-- Signing up created a `players` row and nothing else. A `league_entries` row
-- was only ever created by the join button on the dashboard — which the payment
-- gate refuses to show an unpaid player. And the admin panel listed ENTRIES, so
-- a player with no entry was invisible and had no row to tick paid.
--
-- The result was a closed loop that no new player could escape:
--
--     sign up  ->  no entry  ->  gate sends them to /payment
--                            ->  admin cannot see them
--                            ->  nobody can mark them paid
--                            ->  gate sends them to /payment ...
--
-- Two changes break it. admin_roster() lists every PLAYER and left-joins their
-- entry, so a signup shows up the moment it exists. admin_set_paid() creates the
-- entry if it is missing instead of assuming one is already there.
--
-- ── On removal ──────────────────────────────────────────────────────────────
--
-- Deleting a player deletes their login, their picks and their chips, and there
-- is no undo in Postgres. So removal is two steps: mark, which hides them
-- everywhere and blocks their login but keeps every row, and purge, which is
-- final and refuses to run on anyone who was not marked first.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. The mark.
--
-- Not in any column GRANT to `authenticated`, so a player can neither mark
-- somebody else for deletion nor clear their own mark. Admin RPCs only.
-- -----------------------------------------------------------------------------

alter table players add column if not exists pending_delete_at timestamptz;

-- -----------------------------------------------------------------------------
-- 2. A marked player disappears from the public competition immediately.
--    That is what makes the undo window meaningful: they are gone from
--    everyone else's view, but nothing has actually been destroyed.
-- -----------------------------------------------------------------------------

drop view if exists standings cascade;

create view standings as
select
  le.league_id,
  le.player_id,
  pl.username,
  pl.full_name,
  coalesce(sum(pr.points), 0)::integer                          as points,
  count(pr.id) filter (where pr.points in (5,10))::integer      as exact_scores,
  count(pr.id) filter (where pr.points in (3,5,6,10))::integer  as correct_outcomes,
  coalesce(sum(pr.points) filter (where c.kind = 'joker'), 0)::integer as joker_points,
  count(pr.id) filter (where pr.points = 2)::integer            as wildcard_saves,
  count(pr.id)::integer                                         as picks_made,
  rank() over (
    partition by le.league_id
    order by coalesce(sum(pr.points), 0)                                 desc,
             count(pr.id) filter (where pr.points in (5,10))             desc,
             count(pr.id) filter (where pr.points in (3,5,6,10))         desc,
             coalesce(sum(pr.points) filter (where c.kind = 'joker'), 0) desc
  )::integer                                                    as rank,
  row_number() over (
    partition by le.league_id
    order by coalesce(sum(pr.points), 0)                                 desc,
             count(pr.id) filter (where pr.points in (5,10))             desc,
             count(pr.id) filter (where pr.points in (3,5,6,10))         desc,
             coalesce(sum(pr.points) filter (where c.kind = 'joker'), 0) desc,
             pl.username                                                 asc
  )::integer                                                    as ordering
from league_entries le
join players pl on pl.id = le.player_id
left join matches m      on m.league_id = le.league_id
left join predictions pr on pr.match_id = m.id and pr.player_id = le.player_id
left join chips c        on c.match_id  = pr.match_id
                        and c.player_id = pr.player_id
                        and c.kind      = 'joker'
where pl.pending_delete_at is null
group by le.league_id, le.player_id, pl.username, pl.full_name;

grant select on standings to authenticated;

-- Dropped by the CASCADE above; rebuilt unchanged.
create view player_history
with (security_invoker = true) as
select s.player_id, s.username,
       l.id as league_id, l.slug, l.name as league_name, l.sequence,
       s.points, s.rank, s.exact_scores, s.correct_outcomes, l.ends_at
  from standings s
  join leagues l on l.id = s.league_id
 -- Only finished leagues. Dropping this clause makes an in-progress league show
 -- up as settled history, which suite 6 catches.
 where l.status = 'complete';

grant select on player_history to authenticated;

-- A marked player cannot sign in. Same NULL as an unknown username, so the
-- login form still reveals nothing about which accounts exist.
create or replace function login_email(p_username text)
returns text
language sql
stable
security definer
set search_path = public, auth
as $$
  select u.email
    from players p
    join auth.users u on u.id = p.id
   where lower(p.username) = lower(trim(p_username))
     and p.pending_delete_at is null;
$$;

grant execute on function login_email(text) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. The roster. Every player, whether or not they have an entry.
--
-- This is the fix for "I cannot see the players in the admin panel". The old
-- query started FROM league_entries, so it could only ever show people who had
-- already joined — which, behind the payment gate, was nobody.
-- -----------------------------------------------------------------------------

create or replace function admin_roster(p_league_id bigint)
returns table (
  player_id         uuid,
  username          text,
  full_name         text,
  is_admin          boolean,
  entry_id          bigint,
  joined            boolean,
  paid              boolean,
  joined_at         timestamptz,
  created_at        timestamptz,
  picks_made        integer,
  points            integer,
  pending_delete_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.id, p.username, p.full_name, p.is_admin,
    le.id, le.id is not null, coalesce(le.paid, false), le.joined_at, p.created_at,
    coalesce(st.picks_made, 0), coalesce(st.points, 0),
    p.pending_delete_at
  from players p
  left join league_entries le
    on le.player_id = p.id and le.league_id = p_league_id
  -- Counts come from the same view the public leaderboard uses, so the admin
  -- panel and the leaderboard can never disagree about somebody's total.
  left join standings st
    on st.player_id = p.id and st.league_id = p_league_id
  where is_admin()
  order by p.pending_delete_at nulls first, lower(p.username);
$$;

revoke execute on function admin_roster(bigint) from anon, public;
grant execute on function admin_roster(bigint) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Mark paid, creating the entry when there is not one.
--
-- The client used to UPDATE league_entries directly, which silently did nothing
-- when the row did not exist — `update ... where id = null` affects zero rows
-- and reports success.
-- -----------------------------------------------------------------------------

create or replace function admin_set_paid(p_player_id uuid, p_league_id bigint, p_paid boolean)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare v_entry bigint;
begin
  if not is_admin() then
    raise exception 'Only an admin can change payment status'
      using errcode = 'insufficient_privilege';
  end if;

  -- SECURITY DEFINER deliberately bypasses entries_insert_own's "before the
  -- league starts" condition. An admin taking cash from a latecomer mid-league
  -- should be able to enter them; a player entering themselves should not.
  insert into league_entries (league_id, player_id, paid)
  values (p_league_id, p_player_id, p_paid)
  on conflict (league_id, player_id) do update set paid = excluded.paid
  returning id into v_entry;

  return v_entry;
end;
$$;

revoke execute on function admin_set_paid(uuid, bigint, boolean) from anon, public;
grant execute on function admin_set_paid(uuid, bigint, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Removal, step one: mark. Reversible, destroys nothing.
-- -----------------------------------------------------------------------------

create or replace function admin_mark_for_deletion(p_player_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare v_when timestamptz;
begin
  if not is_admin() then
    raise exception 'Only an admin can remove a player'
      using errcode = 'insufficient_privilege';
  end if;
  -- Removing yourself by accident while holding the only admin account would
  -- lock everybody out of the panel permanently.
  if p_player_id = auth.uid() then
    raise exception 'You cannot remove your own account';
  end if;
  if (select is_admin from players where id = p_player_id) then
    raise exception 'Demote this player before removing them';
  end if;

  update players set pending_delete_at = now()
   where id = p_player_id and pending_delete_at is null
  returning pending_delete_at into v_when;

  if v_when is null then
    select pending_delete_at into v_when from players where id = p_player_id;
  end if;
  return v_when;
end;
$$;

create or replace function admin_cancel_deletion(p_player_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    raise exception 'Only an admin can restore a player'
      using errcode = 'insufficient_privilege';
  end if;
  update players set pending_delete_at = null where id = p_player_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Removal, step two: purge. Final.
--
-- Deletes the auth user. players.id references auth.users(id) ON DELETE CASCADE,
-- and predictions / chips / league_entries cascade from players, so one delete
-- takes the whole account with it and cannot leave an orphan behind.
--
-- Refuses anyone who was not marked first, so a mis-click cannot destroy an
-- account in one action.
-- -----------------------------------------------------------------------------

create or replace function admin_purge_player(p_player_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare v_name text; v_picks int; v_marked timestamptz;
begin
  if not is_admin() then
    raise exception 'Only an admin can remove a player'
      using errcode = 'insufficient_privilege';
  end if;
  if p_player_id = auth.uid() then
    raise exception 'You cannot remove your own account';
  end if;

  select username, pending_delete_at into v_name, v_marked
    from players where id = p_player_id;
  if v_name is null then
    raise exception 'No such player';
  end if;
  if v_marked is null then
    raise exception 'Mark % for removal first — purging is not a one-click action', v_name;
  end if;
  if (select is_admin from players where id = p_player_id) then
    raise exception 'Demote this player before removing them';
  end if;

  select count(*) into v_picks from predictions where player_id = p_player_id;

  delete from auth.users where id = p_player_id;

  return jsonb_build_object('username', v_name, 'picks_deleted', v_picks);
end;
$$;

revoke execute on function admin_mark_for_deletion(uuid), admin_cancel_deletion(uuid),
                          admin_purge_player(uuid)
  from anon, public;
grant execute on function admin_mark_for_deletion(uuid), admin_cancel_deletion(uuid),
                         admin_purge_player(uuid)
  to authenticated;

-- -----------------------------------------------------------------------------
-- 7. What the QR code actually charges.
--
-- The UPI QR at /public/qr-code.png is a FIXED-AMOUNT code — it has ₹500 encoded
-- in it, so scanning it prefills the amount and the player cannot get it wrong.
-- That is a real improvement over an open QR, and it comes with a trap: the
-- entry fee lives in `leagues.entry_fee` and can be changed per league from the
-- admin panel, while the amount in the QR image can only be changed by
-- generating a new image.
--
-- Change the fee for league 2 and forget the QR, and every player pays the old
-- amount while the pot and the payouts are computed from the new one. Nothing
-- would error; the money would simply be wrong.
--
-- So the admin records what the QR encodes, and the payment page refuses to show
-- the QR when the two disagree. One column to stop a silent accounting fault.
-- -----------------------------------------------------------------------------

alter table settings add column if not exists qr_amount integer
  check (qr_amount is null or qr_amount >= 0);

comment on column settings.qr_amount is
  'The rupee amount encoded in public/qr-code.png. When this does not equal the current league entry fee the payment page hides the QR and tells players to use the UPI ID instead. NULL means the QR carries no fixed amount.';

grant update (upi_id, upi_name, payment_note, qr_amount) on settings to authenticated;

-- -----------------------------------------------------------------------------
-- 8. A marked player is not worth announcing, and should not be chased for
--    picks either.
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
  with claimed as (
    update players
       set announced_at = now()
     where announced_at is null
       and pending_delete_at is null
    returning username, full_name, created_at
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'username',  username,
           'full_name', full_name,
           'joined_at', created_at
         ) order by created_at), '[]'::jsonb)
    into v_signups
    from claimed;

  select count(*) into v_total from players where pending_delete_at is null;

  with claimed as (
    update league_entries le
       set paid_announced_at = now()
     where le.paid and le.paid_announced_at is null
       and exists (select 1 from players p
                    where p.id = le.player_id and p.pending_delete_at is null)
    returning le.player_id, le.league_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'username',    p.username,
           'full_name',   p.full_name,
           'league',      l.name,
           'paid_count',  cnt.paid_count,
           'pot',         l.entry_fee * cnt.paid_count,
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

revoke execute on function claim_announcements() from authenticated, anon, public;


-- ###########################################################################
-- ## 0015_league_names.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0015 — league names
--
-- Six leagues, named in terrace English rather than by season. The old set had
-- "Deep Winter" and "Late Winter" side by side, which nobody could tell apart in
-- conversation, and mixed a season ("Autumn") with an event ("Festive").
--
--   1  GW1–5    Early Doors      the first look at everyone
--   2  GW6–10   Finding Feet     the table starts to mean something
--   3  GW11–20  The Pile-Up      TEN gameweeks — the festive congestion
--   4  GW21–25  Winter Grind     January, when nobody wants to be there
--   5  GW26–30  Fergie Time      the closing minutes
--   6  GW31–38  The Run-In       eight gameweeks to settle it
--
-- ── Why the slugs are NOT renamed ───────────────────────────────────────────
--
-- Only `name` changes. `slug` is an identifier, not a label: db/tests/05_sync.sql
-- asserts that gameweek 31 routes to slug 'run-in', and refresh_league_windows()
-- keys off the leagues rows themselves. Renaming an identifier because its
-- display label changed is how a system acquires a class of bug where two
-- things that used to be the same thing quietly are not. So slug 'late-winter'
-- now displays as "Fergie Time", and that mismatch is deliberate — the slug is
-- never shown to a player.
--
-- Keyed by `sequence` rather than slug or id, so it does the right thing on a
-- fresh database and on the live one alike.
-- =============================================================================

update leagues set name = case sequence
  when 1 then 'Early Doors'
  when 2 then 'Finding Feet'
  when 3 then 'The Pile-Up'
  when 4 then 'Winter Grind'
  when 5 then 'Fergie Time'
  when 6 then 'The Run-In'
  else name
end
where sequence between 1 and 6;


-- ###########################################################################
-- ## 0016_schedule_changes.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0016 — surviving the Premier League's schedule
--
-- Four things the fixture list does to us, and what happens today:
--
--   1. A KICKOFF MOVES (TV picks). Already handled: lock_at is generated from
--      kickoff, so the 60-minute lock follows automatically. No change here.
--
--   2. A MATCH CHANGES GAMEWEEK. Chips carry a composite foreign key on
--      (match_id, league_id, gameweek). If any player has a joker or wildcard on
--      that match, the upsert violates it — and because sync_matches writes all
--      380 rows in one statement, THE ENTIRE SYNC ABORTS. No fixtures, no
--      scores, no pick sheets, every 15 minutes, until a human notices.
--
--   3. A MATCH IS POSTPONED. recalculate_scores ignores it correctly, but it
--      still counts as an owed pick forever, so the chase-up list nags everyone
--      about a game nobody is playing.
--
--   4. A MATCH IS AWARDED. football-data.org's status vocabulary includes
--      AWARDED — a result decided off the pitch, a forfeit. map_feed_status did
--      not list it, so it fell through to 'scheduled': a real, final result that
--      would never score and would block its league from ever completing.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. AWARDED is a result.
-- -----------------------------------------------------------------------------

create or replace function map_feed_status(p_status text)
returns text
language sql
immutable
as $$
  select case upper(coalesce(p_status,''))
    when 'IN_PLAY'   then 'live'
    when 'PAUSED'    then 'live'
    when 'FINISHED'  then 'finished'
    -- A forfeit or a result awarded by the league is final. Treating it as
    -- 'scheduled' meant it never scored and its league never completed.
    when 'AWARDED'   then 'finished'
    when 'POSTPONED' then 'postponed'
    when 'SUSPENDED' then 'postponed'
    when 'CANCELLED' then 'postponed'
    when 'CANCELED'  then 'postponed'
    else 'scheduled'
  end;
$$;

-- -----------------------------------------------------------------------------
-- 2. Let the admin pin a match to a gameweek.
--
-- football-data.org's docs do not say whether a rearranged fixture keeps its
-- original matchday, and in practice a Premier League game moved to February is
-- usually still "matchday 20". So when the competition genuinely re-homes a
-- match, somebody has to say so — and the feed must not undo it fifteen minutes
-- later. A pinned match keeps the gameweek and league the admin gave it.
-- -----------------------------------------------------------------------------

alter table matches add column if not exists gameweek_pinned boolean not null default false;

comment on column matches.gameweek_pinned is
  'Set by admin_move_match(). While true, sync_matches() keeps this match''s gameweek and league instead of taking them from the feed.';

-- -----------------------------------------------------------------------------
-- 3. Postponed matches are not owed picks.
-- -----------------------------------------------------------------------------

drop view if exists pick_status;

create view pick_status as
select le.league_id,
       m.gameweek,
       pl.id       as player_id,
       pl.username,
       count(m.id)::integer                  as matches,
       count(p.id)::integer                  as picks_made,
       (count(m.id) - count(p.id))::integer  as picks_left
  from league_entries le
  join players pl   on pl.id = le.player_id
  join matches m    on m.league_id = le.league_id
                   -- A called-off match cannot be picked and must not be chased.
                   and m.status <> 'postponed'
  left join predictions p
         on p.match_id = m.id and p.player_id = le.player_id
 where is_admin() or pl.id = auth.uid()
 group by le.league_id, m.gameweek, pl.id, pl.username;

grant select on pick_status to authenticated;

-- -----------------------------------------------------------------------------
-- 4. sync_matches(), able to survive a gameweek change.
--
-- Two changes from 0005:
--
--   * A PINNED match keeps its gameweek and league. The feed still updates its
--     kickoff, scores and status — only the gameweek is the admin's.
--
--   * Chips on a match whose gameweek is ABOUT TO CHANGE are deleted first, in
--     the same statement. Without this the composite foreign key aborts the
--     whole upsert and the sync stops dead for every match, not just this one.
--     Deleting is the honest outcome rather than dragging the chip along: a
--     joker is a per-gameweek resource, so a chip that follows its match into
--     another week either gives the player two jokers there or leaves the
--     original week without one. Dropping it hands the chip back, and the count
--     is reported so it is visible rather than silent.
-- -----------------------------------------------------------------------------

create or replace function sync_matches(p_matches jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  with incoming as (
    select
      x->>'external_id'                    as external_id,
      (x->>'gameweek')::integer            as gameweek,
      x->>'home'                           as home,
      x->>'away'                           as away,
      nullif(x->>'home_logo','')           as home_logo,
      nullif(x->>'away_logo','')           as away_logo,
      (x->>'kickoff')::timestamptz         as kickoff,
      nullif(x->>'home_score','')::integer as home_score,
      nullif(x->>'away_score','')::integer as away_score,
      map_feed_status(x->>'status')        as status
    from jsonb_array_elements(p_matches) x
    where x->>'external_id' is not null
      and x->>'gameweek'    is not null
      and x->>'kickoff'     is not null
  ),
  resolved as (
    select i.*, l.id as league_id
      from incoming i
      join leagues l on i.gameweek between l.first_gw and l.last_gw
  ),
  -- Which existing matches are genuinely moving week? Pinned ones are not.
  moving as (
    select m.id as match_id, m.gameweek as old_gw, r.gameweek as new_gw
      from matches m
      join resolved r on r.external_id = m.external_id
     where not m.gameweek_pinned
       and r.gameweek is distinct from m.gameweek
  ),
  -- Must happen before the upsert or the composite FK refuses it.
  dropped as (
    delete from chips c
     using moving mv
     where c.match_id = mv.match_id
    returning c.id
  ),
  ins as (
    insert into matches as m
      (league_id, external_id, gameweek, home, away,
       home_logo, away_logo, kickoff, home_score, away_score, status)
    select league_id, external_id, gameweek, home, away,
           home_logo, away_logo, kickoff, home_score, away_score, status
      from resolved
    on conflict (external_id) do update set
      -- A pinned match keeps the admin's gameweek and league.
      league_id  = case when m.gameweek_pinned then m.league_id else excluded.league_id end,
      gameweek   = case when m.gameweek_pinned then m.gameweek  else excluded.gameweek  end,
      home       = excluded.home,
      away       = excluded.away,
      home_logo  = coalesce(excluded.home_logo,  m.home_logo),
      away_logo  = coalesce(excluded.away_logo,  m.away_logo),
      kickoff    = excluded.kickoff,
      home_score = coalesce(excluded.home_score, m.home_score),
      away_score = coalesce(excluded.away_score, m.away_score),
      status     = excluded.status
    returning (xmax = 0) as was_insert
  ),
  agg as (
    select count(*)                                as applied,
           count(*) filter (where was_insert)      as inserted,
           count(*) filter (where not was_insert)  as updated
      from ins
  )
  select jsonb_build_object(
           'received',  (select count(*) from incoming),
           'applied',   agg.applied,
           'inserted',  agg.inserted,
           'updated',   agg.updated,
           'moved_gameweek', (select count(*) from moving),
           'chips_dropped',  (select count(*) from dropped),
           'unmatched_gameweek', (select count(*) from incoming) - agg.applied
         )
    into v_result
    from agg;

  return v_result;
end;
$$;

revoke execute on function sync_matches(jsonb) from authenticated, anon, public;

-- -----------------------------------------------------------------------------
-- 5. Move a match by hand, and pin it there.
--
-- The lever for "the league has rearranged this game into another week". Picks
-- travel with the match, because a prediction is about a scoreline and that does
-- not change. Chips do not, for the reason above.
-- -----------------------------------------------------------------------------

create or replace function admin_move_match(p_match_id bigint, p_gameweek integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_league bigint; v_old int; v_chips int; v_name text;
begin
  if not is_admin() then
    raise exception 'Only an admin can move a match'
      using errcode = 'insufficient_privilege';
  end if;
  if p_gameweek is null or p_gameweek < 1 or p_gameweek > 38 then
    raise exception 'Gameweek must be between 1 and 38';
  end if;

  select gameweek, home || ' v ' || away into v_old, v_name
    from matches where id = p_match_id;
  if v_name is null then raise exception 'No such match'; end if;

  select id into v_league from leagues
   where p_gameweek between first_gw and last_gw;
  if v_league is null then
    raise exception 'No league covers gameweek %', p_gameweek;
  end if;

  delete from chips where match_id = p_match_id;
  get diagnostics v_chips = row_count;

  update matches
     set gameweek = p_gameweek, league_id = v_league, gameweek_pinned = true
   where id = p_match_id;

  return jsonb_build_object(
    'match', v_name, 'from_gameweek', v_old, 'to_gameweek', p_gameweek,
    'league', (select name from leagues where id = v_league),
    'chips_dropped', v_chips
  );
end;
$$;

/** Hand a match back to the feed. */
create or replace function admin_unpin_match(p_match_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    raise exception 'Only an admin can unpin a match'
      using errcode = 'insufficient_privilege';
  end if;
  update matches set gameweek_pinned = false where id = p_match_id;
end;
$$;

revoke execute on function admin_move_match(bigint, integer), admin_unpin_match(bigint)
  from anon, public;
grant execute on function admin_move_match(bigint, integer), admin_unpin_match(bigint)
  to authenticated;


-- ###########################################################################
-- ## 0017_moved_matches_and_split.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0017 — moved matches wipe their picks, and a new prize split
--
-- ── Why a moved match loses its predictions ─────────────────────────────────
--
-- 0016 let a rearranged fixture change gameweek and carried the predictions
-- along with it. That is wrong when the move crosses a league boundary. A game
-- pulled out of GW4 (Early Doors) and replayed in GW7 (Finding Feet) would
-- arrive with picks already on it from people who were playing a different
-- competition, against entrants of the new league who never got to pick it.
--
-- So the match arrives clean: every prediction and every chip on it is removed,
-- and everyone in the new league picks it from scratch. Simpler to explain, and
-- nobody starts a gameweek with a pick their rivals could not have made.
--
-- ONE EXCEPTION, and it matters: a match that has already been PLAYED keeps
-- everything. Renumbering a finished fixture must not erase results people have
-- already been scored on — that would silently rewrite a settled leaderboard.
-- =============================================================================

alter table matches add column if not exists moved_at   timestamptz;
alter table matches add column if not exists moved_from integer;

comment on column matches.moved_at is
  'When this match was last moved to a different gameweek. Drives the banner on the predictions page telling players their picks were cleared.';

-- -----------------------------------------------------------------------------
-- One place that decides what a move does, so the sync path and the admin path
-- cannot drift apart.
-- -----------------------------------------------------------------------------

create or replace function clear_moved_match(p_match_id bigint, p_from_gw integer)
returns jsonb
language plpgsql
as $$
declare v_preds int := 0; v_chips int := 0; v_played boolean;
begin
  select status = 'finished' or kickoff <= now()
    into v_played from matches where id = p_match_id;

  -- A played match keeps its picks. Its result is already on the leaderboard.
  if coalesce(v_played, false) then
    update matches set moved_at = now(), moved_from = p_from_gw where id = p_match_id;
    return jsonb_build_object('predictions_cleared', 0, 'chips_cleared', 0, 'kept', true);
  end if;

  delete from predictions where match_id = p_match_id;
  get diagnostics v_preds = row_count;
  delete from chips where match_id = p_match_id;
  get diagnostics v_chips = row_count;

  update matches set moved_at = now(), moved_from = p_from_gw where id = p_match_id;

  return jsonb_build_object(
    'predictions_cleared', v_preds, 'chips_cleared', v_chips, 'kept', false);
end;
$$;

-- -----------------------------------------------------------------------------
-- sync_matches(): a feed-driven gameweek change clears the match too.
--
-- Same shape as 0016 — the clearing has to happen BEFORE the upsert or the
-- composite foreign key on chips aborts the whole statement — but predictions
-- go as well now, and only for matches that have not been played.
-- -----------------------------------------------------------------------------

create or replace function sync_matches(p_matches jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  with incoming as (
    select
      x->>'external_id'                    as external_id,
      (x->>'gameweek')::integer            as gameweek,
      x->>'home'                           as home,
      x->>'away'                           as away,
      nullif(x->>'home_logo','')           as home_logo,
      nullif(x->>'away_logo','')           as away_logo,
      (x->>'kickoff')::timestamptz         as kickoff,
      nullif(x->>'home_score','')::integer as home_score,
      nullif(x->>'away_score','')::integer as away_score,
      map_feed_status(x->>'status')        as status
    from jsonb_array_elements(p_matches) x
    where x->>'external_id' is not null
      and x->>'gameweek'    is not null
      and x->>'kickoff'     is not null
  ),
  resolved as (
    select i.*, l.id as league_id
      from incoming i
      join leagues l on i.gameweek between l.first_gw and l.last_gw
  ),
  moving as (
    select m.id as match_id, m.gameweek as old_gw,
           (m.status = 'finished' or m.kickoff <= now()) as played
      from matches m
      join resolved r on r.external_id = m.external_id
     where not m.gameweek_pinned
       and r.gameweek is distinct from m.gameweek
  ),
  cleared as (
    select mv.match_id, clear_moved_match(mv.match_id, mv.old_gw) as result
      from moving mv
  ),
  ins as (
    insert into matches as m
      (league_id, external_id, gameweek, home, away,
       home_logo, away_logo, kickoff, home_score, away_score, status)
    select league_id, external_id, gameweek, home, away,
           home_logo, away_logo, kickoff, home_score, away_score, status
      from resolved
    on conflict (external_id) do update set
      league_id  = case when m.gameweek_pinned then m.league_id else excluded.league_id end,
      gameweek   = case when m.gameweek_pinned then m.gameweek  else excluded.gameweek  end,
      home       = excluded.home,
      away       = excluded.away,
      home_logo  = coalesce(excluded.home_logo,  m.home_logo),
      away_logo  = coalesce(excluded.away_logo,  m.away_logo),
      kickoff    = excluded.kickoff,
      home_score = coalesce(excluded.home_score, m.home_score),
      away_score = coalesce(excluded.away_score, m.away_score),
      status     = excluded.status
    returning (xmax = 0) as was_insert
  ),
  agg as (
    select count(*)                                as applied,
           count(*) filter (where was_insert)      as inserted,
           count(*) filter (where not was_insert)  as updated
      from ins
  )
  select jsonb_build_object(
           'received',  (select count(*) from incoming),
           'applied',   agg.applied,
           'inserted',  agg.inserted,
           'updated',   agg.updated,
           'moved_gameweek',     (select count(*) from cleared),
           'picks_cleared',      (select coalesce(sum((result->>'predictions_cleared')::int),0) from cleared),
           'chips_dropped',      (select coalesce(sum((result->>'chips_cleared')::int),0) from cleared),
           'unmatched_gameweek', (select count(*) from incoming) - agg.applied
         )
    into v_result
    from agg;

  return v_result;
end;
$$;

revoke execute on function sync_matches(jsonb) from authenticated, anon, public;

-- -----------------------------------------------------------------------------
-- admin_move_match(): same rule, by hand.
-- -----------------------------------------------------------------------------

create or replace function admin_move_match(p_match_id bigint, p_gameweek integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_league bigint; v_old int; v_name text; v_cleared jsonb;
begin
  if not is_admin() then
    raise exception 'Only an admin can move a match'
      using errcode = 'insufficient_privilege';
  end if;
  if p_gameweek is null or p_gameweek < 1 or p_gameweek > 38 then
    raise exception 'Gameweek must be between 1 and 38';
  end if;

  select gameweek, home || ' v ' || away into v_old, v_name
    from matches where id = p_match_id;
  if v_name is null then raise exception 'No such player or match'; end if;
  if v_old = p_gameweek then
    raise exception '% is already in gameweek %', v_name, p_gameweek;
  end if;

  select id into v_league from leagues
   where p_gameweek between first_gw and last_gw;
  if v_league is null then
    raise exception 'No league covers gameweek %', p_gameweek;
  end if;

  v_cleared := clear_moved_match(p_match_id, v_old);

  update matches
     set gameweek = p_gameweek, league_id = v_league, gameweek_pinned = true
   where id = p_match_id;

  return jsonb_build_object(
    'match', v_name, 'from_gameweek', v_old, 'to_gameweek', p_gameweek,
    'league', (select name from leagues where id = v_league),
    'picks_cleared', v_cleared->'predictions_cleared',
    'chips_dropped', v_cleared->'chips_cleared',
    'kept_because_played', v_cleared->'kept'
  );
end;
$$;

revoke execute on function admin_move_match(bigint, integer) from anon, public;
grant execute on function admin_move_match(bigint, integer) to authenticated;

-- -----------------------------------------------------------------------------
-- The prize split: the admin's cut drops from 15% to 10%, and the 5% goes to
-- third place. The CHECK on prize_split requires the four to total 100.
-- -----------------------------------------------------------------------------

update prize_split
   set admin_pc = 10, first_pc = 50, second_pc = 25, third_pc = 15
 where id;


-- ###########################################################################
-- ## 0018_schedule_alerts.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0018 — tell the admin when a fixture moves
--
-- The gap this closes. Health check row 13 flags POSTPONED matches, but the
-- moment the league gives that match a new date its status goes back to
-- 'scheduled' and the warning falls silent — while the gameweek may still be
-- wrong. The window in which anyone would notice closes exactly when the
-- problem becomes permanent.
--
-- So the sync records a row every time a fixture's kickoff or gameweek actually
-- moves, and those rows are announced to Telegram through the same claim-once
-- machinery as signups and payments. The admin then decides whether the match
-- is still in the right gameweek — a judgement the feed cannot make for us,
-- because the Premier League keeps calling a rearranged game "Matchweek 20"
-- however long after the fact it is played.
-- =============================================================================

create table if not exists match_changes (
  id           bigint generated always as identity primary key,
  match_id     bigint not null references matches(id) on delete cascade,
  old_kickoff  timestamptz not null,
  new_kickoff  timestamptz not null,
  old_gameweek integer not null,
  new_gameweek integer not null,
  detected_at  timestamptz not null default now(),
  announced_at timestamptz
);

create index if not exists match_changes_unannounced_idx
  on match_changes (announced_at) where announced_at is null;

alter table match_changes enable row level security;
-- Nobody reads this from the browser. It exists for the bot and the health check.
revoke all on match_changes from authenticated, anon;

-- A reschedule of a few seconds is feed jitter, not news. Thirty minutes is
-- comfortably below any real change (TV moves are hours; date changes are days)
-- and comfortably above anything that could be rounding.
create or replace function schedule_change_threshold()
returns interval language sql immutable as $$ select interval '30 minutes' $$;

-- -----------------------------------------------------------------------------
-- sync_matches(): same as 0017, plus it logs what moved.
--
-- The `changed` CTE reads `matches` in the statement's snapshot, so it sees the
-- state BEFORE the upsert regardless of the order the CTEs are written in —
-- which is the only reason old and new values can be captured in one statement.
-- -----------------------------------------------------------------------------

create or replace function sync_matches(p_matches jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  with incoming as (
    select
      x->>'external_id'                    as external_id,
      (x->>'gameweek')::integer            as gameweek,
      x->>'home'                           as home,
      x->>'away'                           as away,
      nullif(x->>'home_logo','')           as home_logo,
      nullif(x->>'away_logo','')           as away_logo,
      (x->>'kickoff')::timestamptz         as kickoff,
      nullif(x->>'home_score','')::integer as home_score,
      nullif(x->>'away_score','')::integer as away_score,
      map_feed_status(x->>'status')        as status
    from jsonb_array_elements(p_matches) x
    where x->>'external_id' is not null
      and x->>'gameweek'    is not null
      and x->>'kickoff'     is not null
  ),
  resolved as (
    select i.*, l.id as league_id
      from incoming i
      join leagues l on i.gameweek between l.first_gw and l.last_gw
  ),
  -- Worth telling a human about: a real move, on a match still to be played.
  -- A finished game whose score is being corrected is not a schedule change.
  changed as (
    select m.id as match_id, m.gameweek as old_gw, r.gameweek as new_gw,
           m.kickoff as old_kick, r.kickoff as new_kick
      from matches m
      join resolved r on r.external_id = m.external_id
     where m.status <> 'finished'
       and m.kickoff > now()
       and ( abs(extract(epoch from (r.kickoff - m.kickoff)))
               >= extract(epoch from schedule_change_threshold())
          or (not m.gameweek_pinned and r.gameweek is distinct from m.gameweek) )
  ),
  logged as (
    insert into match_changes
      (match_id, old_kickoff, new_kickoff, old_gameweek, new_gameweek)
    select match_id, old_kick,
           case when new_kick is null then old_kick else new_kick end,
           old_gw,
           case when new_gw is null then old_gw else new_gw end
      from changed
    returning id
  ),
  moving as (
    select m.id as match_id, m.gameweek as old_gameweek
      from matches m
      join resolved r on r.external_id = m.external_id
     where not m.gameweek_pinned
       and r.gameweek is distinct from m.gameweek
  ),
  cleared as (
    select mv.match_id, clear_moved_match(mv.match_id, mv.old_gameweek) as result
      from moving mv
  ),
  ins as (
    insert into matches as m
      (league_id, external_id, gameweek, home, away,
       home_logo, away_logo, kickoff, home_score, away_score, status)
    select league_id, external_id, gameweek, home, away,
           home_logo, away_logo, kickoff, home_score, away_score, status
      from resolved
    on conflict (external_id) do update set
      league_id  = case when m.gameweek_pinned then m.league_id else excluded.league_id end,
      gameweek   = case when m.gameweek_pinned then m.gameweek  else excluded.gameweek  end,
      home       = excluded.home,
      away       = excluded.away,
      home_logo  = coalesce(excluded.home_logo,  m.home_logo),
      away_logo  = coalesce(excluded.away_logo,  m.away_logo),
      kickoff    = excluded.kickoff,
      home_score = coalesce(excluded.home_score, m.home_score),
      away_score = coalesce(excluded.away_score, m.away_score),
      status     = excluded.status
    returning (xmax = 0) as was_insert
  ),
  agg as (
    select count(*)                                as applied,
           count(*) filter (where was_insert)      as inserted,
           count(*) filter (where not was_insert)  as updated
      from ins
  )
  select jsonb_build_object(
           'received',  (select count(*) from incoming),
           'applied',   agg.applied,
           'inserted',  agg.inserted,
           'updated',   agg.updated,
           'rescheduled',        (select count(*) from logged),
           'moved_gameweek',     (select count(*) from cleared),
           'picks_cleared',      (select coalesce(sum((result->>'predictions_cleared')::int),0) from cleared),
           'chips_dropped',      (select coalesce(sum((result->>'chips_cleared')::int),0) from cleared),
           'unmatched_gameweek', (select count(*) from incoming) - agg.applied
         )
    into v_result
    from agg;

  return v_result;
end;
$$;

revoke execute on function sync_matches(jsonb) from authenticated, anon, public;

-- -----------------------------------------------------------------------------
-- claim_announcements(): schedule changes ride along with signups and payments.
--
-- Same claim-and-return-in-one-statement rule, so the instant /api/notify call
-- and the 15-minute cron cannot both announce the same move.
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
  v_schedule jsonb;
  v_total    int;
begin
  with claimed as (
    update players set announced_at = now()
     where announced_at is null and pending_delete_at is null
    returning username, full_name, created_at
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'username', username, 'full_name', full_name, 'joined_at', created_at
         ) order by created_at), '[]'::jsonb)
    into v_signups from claimed;

  select count(*) into v_total from players where pending_delete_at is null;

  with claimed as (
    update league_entries le set paid_announced_at = now()
     where le.paid and le.paid_announced_at is null
       and exists (select 1 from players p
                    where p.id = le.player_id and p.pending_delete_at is null)
    returning le.player_id, le.league_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'username', p.username, 'full_name', p.full_name, 'league', l.name,
           'paid_count', cnt.paid_count,
           'pot', l.entry_fee * cnt.paid_count,
           'prize_money', floor(l.entry_fee * cnt.paid_count
                                * (100 - (select admin_pc from prize_split where id)) / 100.0)
         ) order by p.username), '[]'::jsonb)
    into v_payments
    from claimed c
    join players p on p.id = c.player_id
    join leagues l on l.id = c.league_id
    cross join lateral (
      select count(*) as paid_count from league_entries le2
       where le2.league_id = c.league_id and le2.paid
    ) cnt;

  with claimed as (
    update match_changes set announced_at = now()
     where announced_at is null
    returning match_id, old_kickoff, new_kickoff, old_gameweek, new_gameweek
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'match',        m.home || ' v ' || m.away,
           'old_kickoff',  c.old_kickoff,
           'new_kickoff',  c.new_kickoff,
           'old_gameweek', c.old_gameweek,
           'new_gameweek', c.new_gameweek,
           'league',       l.name,
           'gameweek_changed', c.old_gameweek is distinct from c.new_gameweek
         ) order by c.new_kickoff), '[]'::jsonb)
    into v_schedule
    from claimed c
    join matches m on m.id = c.match_id
    join leagues l on l.id = m.league_id;

  return jsonb_build_object(
    'signups', v_signups, 'payments', v_payments, 'schedule', v_schedule,
    'total_players', v_total
  );
end;
$$;

revoke execute on function claim_announcements() from authenticated, anon, public;

create or replace function pending_announcements()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case when is_admin() then jsonb_build_object(
    'signups',  (select count(*) from players where announced_at is null),
    'payments', (select count(*) from league_entries where paid and paid_announced_at is null),
    'schedule', (select count(*) from match_changes where announced_at is null)
  ) end;
$$;

revoke execute on function pending_announcements() from anon, public;
grant execute on function pending_announcements() to authenticated;


-- ###########################################################################
-- ## 0019_public_prize_split.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0019 — the prize split is public, and read from one place
--
-- The split was written down in THREE places: prize_split (which decides the
-- money), a constant in Leaderboard.jsx, and prose in Rules.jsx. Changing the
-- admin cut from 15% to 10% in migration 0017 moved the money and left both
-- screens saying 15%.
--
-- That is not a stale label. The leaderboard COMPUTES the rupee figures from its
-- own constants, so after 0017 it would have shown third place ₹350 while
-- league_payouts() actually paid ₹525. A screen that misstates the money in a
-- game people have paid into is the worst kind of wrong.
--
-- Both screens now read prize_split. The rules page is reachable before signing
-- in — it is linked from the landing page for people deciding whether to join —
-- so anon needs to read it too. There is nothing sensitive here: this is the
-- single most public fact about the competition.
-- =============================================================================

drop policy if exists prize_split_read on prize_split;
create policy prize_split_read on prize_split
  for select to anon, authenticated using (true);

grant select on prize_split to anon;


-- ###########################################################################
-- ## 0020_club_badges.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0020 — the club you support
--
-- ── Where the crests come from ──────────────────────────────────────────────
--
-- Nowhere new. football-data.org puts a crest URL on every team of every
-- fixture, and sync_matches already stores them as matches.home_logo /
-- away_logo. So the club list is DERIVED from the fixture list rather than
-- typed out: no asset files to ship, no hardcoded list of twenty clubs to
-- update every August, and a promoted side appears the moment its first fixture
-- syncs. The season the Premier League adds a team, this needs no change.
-- =============================================================================

create table if not exists clubs (
  name       text primary key,
  crest      text,
  updated_at timestamptz not null default now()
);

alter table clubs enable row level security;
-- drop-then-create so the whole migration can be re-run safely; a bare CREATE
-- POLICY aborts on the second run and takes the rest of the file with it.
drop policy if exists clubs_read on clubs;
create policy clubs_read on clubs for select to anon, authenticated using (true);
grant select on clubs to anon, authenticated;

-- -----------------------------------------------------------------------------
-- Rebuild the club list from whatever the fixture list currently contains.
--
-- A crest is only overwritten when the feed offers a non-null one, for the same
-- reason scores are COALESCEd in sync_matches: a feed that has not caught up
-- must never blank out something we already had.
-- -----------------------------------------------------------------------------

create or replace function refresh_clubs()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare v_rows integer;
begin
  with teams as (
    select home as name, home_logo as crest from matches
    union all
    select away, away_logo from matches
  ),
  best as (
    -- max() over crest picks a non-null one when any row has it.
    select name, max(crest) as crest from teams where name is not null group by name
  )
  insert into clubs (name, crest)
  select name, crest from best
  on conflict (name) do update
    set crest = coalesce(excluded.crest, clubs.crest),
        updated_at = now()
  where clubs.crest is distinct from coalesce(excluded.crest, clubs.crest);
  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;

revoke execute on function refresh_clubs() from authenticated, anon, public;

-- -----------------------------------------------------------------------------
-- Which club a player supports. Purely cosmetic — nothing scores from it.
--
-- ON UPDATE CASCADE because the club NAME is the key, and the name comes from
-- the feed: football-data occasionally adjusts a shortName ("Spurs" ->
-- "Tottenham"), and without the cascade that rename would orphan every player
-- who picked them.
-- -----------------------------------------------------------------------------

alter table players add column if not exists club text
  references clubs(name) on update cascade on delete set null;

-- The player sets their own, alongside the other profile fields. There is no
-- lock: it is a badge, not a scoring input, and the group is a better deterrent
-- against glory-hunting than a constraint would be.
grant update (tagline, profile_background, club) on players to authenticated;

-- -----------------------------------------------------------------------------
-- Carry it onto the leaderboard and the Sideline.
-- -----------------------------------------------------------------------------

drop view if exists standings cascade;

create view standings as
select
  le.league_id, le.player_id, pl.username, pl.full_name,
  pl.club, c.crest as club_crest,
  coalesce(sum(pr.points), 0)::integer                          as points,
  count(pr.id) filter (where pr.points in (5,10))::integer      as exact_scores,
  count(pr.id) filter (where pr.points in (3,5,6,10))::integer  as correct_outcomes,
  coalesce(sum(pr.points) filter (where c2.kind = 'joker'), 0)::integer as joker_points,
  count(pr.id) filter (where pr.points = 2)::integer            as wildcard_saves,
  count(pr.id)::integer                                         as picks_made,
  rank() over (
    partition by le.league_id
    order by coalesce(sum(pr.points), 0)                                  desc,
             count(pr.id) filter (where pr.points in (5,10))              desc,
             count(pr.id) filter (where pr.points in (3,5,6,10))          desc,
             coalesce(sum(pr.points) filter (where c2.kind = 'joker'), 0) desc
  )::integer                                                    as rank,
  row_number() over (
    partition by le.league_id
    order by coalesce(sum(pr.points), 0)                                  desc,
             count(pr.id) filter (where pr.points in (5,10))              desc,
             count(pr.id) filter (where pr.points in (3,5,6,10))          desc,
             coalesce(sum(pr.points) filter (where c2.kind = 'joker'), 0) desc,
             pl.username                                                  asc
  )::integer                                                    as ordering
from league_entries le
join players pl on pl.id = le.player_id
left join clubs c on c.name = pl.club
left join matches m      on m.league_id = le.league_id
left join predictions pr on pr.match_id = m.id and pr.player_id = le.player_id
left join chips c2       on c2.match_id  = pr.match_id
                        and c2.player_id = pr.player_id
                        and c2.kind      = 'joker'
where pl.pending_delete_at is null
group by le.league_id, le.player_id, pl.username, pl.full_name, pl.club, c.crest;

grant select on standings to authenticated;

create view player_history
with (security_invoker = true) as
select s.player_id, s.username,
       l.id as league_id, l.slug, l.name as league_name, l.sequence,
       s.points, s.rank, s.exact_scores, s.correct_outcomes, l.ends_at
  from standings s
  join leagues l on l.id = s.league_id
 where l.status = 'complete';

grant select on player_history to authenticated;

-- player_profiles is what the profile page reads, and it is a VIEW — so adding
-- a column to `players` is not enough, and PostgREST cannot embed clubs(crest)
-- through a view because there is no foreign key to follow. The crest is joined
-- in here instead, and the page selects plain columns.
drop view if exists player_profiles;

create view player_profiles
with (security_invoker = true) as
select p.id, p.username, p.full_name, p.tagline, p.profile_background,
       p.created_at, p.club, c.crest as club_crest
  from players p
  left join clubs c on c.name = p.club;

grant select on player_profiles to authenticated;

drop view if exists sideline_feed;

create view sideline_feed
with (security_invoker = true) as
select sm.id, sm.kind, sm.author_id, pl.username as author_name,
       pl.club as author_club, c.crest as author_crest,
       sm.body, sm.reaction, sm.match_id, sm.league_id, sm.payload,
       sm.created_at, sm.edited_at, sm.deleted_at
  from sideline_messages sm
  left join players pl on pl.id = sm.author_id
  left join clubs c    on c.name = pl.club;

grant select on sideline_feed to authenticated;

-- -----------------------------------------------------------------------------
-- Populate now, and keep it fresh on every sync.
-- -----------------------------------------------------------------------------

select refresh_clubs();

create or replace function sync_all(p_matches jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sync    jsonb;
  v_windows integer;
  v_clubs   integer;
  v_scored  integer := 0;
  v_posted  integer;
  l         record;
begin
  v_sync    := sync_matches(p_matches);
  v_windows := refresh_league_windows();
  v_clubs   := refresh_clubs();

  for l in select id from leagues loop
    v_scored := v_scored + recalculate_scores(l.id);
  end loop;

  v_posted := publish_locked_picks();

  update leagues set status = 'active'
   where status in ('upcoming','open') and starts_at <= now();
  update leagues set status = 'complete'
   where status = 'active'
     and not exists (
       select 1 from matches m
        where m.league_id = leagues.id and m.status <> 'finished'
     );

  -- Key names are unchanged from 0005 on purpose: suite 5 asserts on them and
  -- /api/sync logs the object verbatim. Only 'clubs_refreshed' is new.
  return v_sync
      || jsonb_build_object(
           'league_windows_refreshed', v_windows,
           'clubs_refreshed',          v_clubs,
           'predictions_rescored',     v_scored,
           'pick_sheets_posted',       v_posted
         );
end;
$$;

revoke execute on function sync_all(jsonb) from authenticated, anon, public;



-- ###########################################################################
-- ## 0021_match_odds.sql
-- ###########################################################################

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


-- ###########################################################################
-- ## 0022_past_picks.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0022 — past predictions, per league and gameweek
--
-- The profile already shows how a player FINISHED each league. This is the
-- layer underneath: what they actually picked, match by match, and what it was
-- worth.
--
-- ── Why this cannot leak an unlocked pick ──────────────────────────────────
-- Two independent guards, either of which would be enough:
--
--   1. `where m.lock_at <= now()` in the view body.
--   2. security_invoker = true, so predictions_read from 0002 still applies to
--      whoever is querying — your own picks always, everyone else's only after
--      their match has locked.
--
-- The second is the one that matters. A view without it runs as its owner,
-- which is postgres, which bypasses RLS entirely — and this view is queried
-- with an arbitrary player_id straight from the URL. That combination is
-- exactly how a "view someone's profile" page becomes a way to read the
-- favourite's picks an hour before kickoff.
-- =============================================================================

create or replace view player_picks
with (security_invoker = true) as
select p.player_id,
       m.league_id,
       l.name       as league_name,
       l.sequence   as league_sequence,
       m.gameweek,
       m.id         as match_id,
       m.kickoff,
       m.home, m.away,
       m.home_logo, m.away_logo,
       m.home_score, m.away_score,
       m.status,
       p.home_score as pick_home,
       p.away_score as pick_away,
       p.points,
       c.kind       as chip
  from predictions p
  join matches m on m.id = p.match_id
  join leagues l on l.id = m.league_id
  left join chips c on c.match_id = p.match_id and c.player_id = p.player_id
 where m.lock_at <= now();

comment on view player_picks is
  'Locked picks with the result beside them. security_invoker keeps predictions_read in force — never drop it, this view is queried with a player_id taken from the URL.';

grant select on player_picks to authenticated;

-- -----------------------------------------------------------------------------
-- Which leagues a player has picks in, for the tab strip.
--
-- A separate call rather than deriving the tabs from the rows, so opening a
-- profile does not pull every pick of every league before it can draw anything.
-- Over a full season that is 380 rows for one tab's worth of reading.
--
-- Not SECURITY DEFINER: it must see exactly what the caller is allowed to see,
-- which for another player is their locked picks only.
-- -----------------------------------------------------------------------------
create or replace function player_pick_leagues(p_player_id uuid)
returns table (
  league_id       bigint,
  league_name     text,
  league_sequence integer,
  picks           integer,
  points          integer
)
language sql
stable
as $$
  select league_id, league_name, league_sequence,
         count(*)::integer,
         coalesce(sum(points), 0)::integer
    from player_picks
   where player_id = p_player_id
   group by league_id, league_name, league_sequence
   order by league_sequence;
$$;

grant execute on function player_pick_leagues(uuid) to authenticated;


-- ###########################################################################
-- ## 0023_standings_and_form.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0023 — the real Premier League table, and recent form
--
-- Two different things that look like one:
--
--   pl_standings  comes from football-data.org, because a league table cannot
--                 be derived from results alone. Points deductions are handed
--                 down mid-season (Everton, Forest, both in living memory) and
--                 nothing in our fixture list records one. A table we computed
--                 ourselves would be confidently wrong for months.
--
--   club_form     is computed from our own finished matches, because it CAN be,
--                 and because the alternative is trusting a `form` string whose
--                 ordering is undocumented. Getting that backwards shows a club
--                 on a three-game losing run as being in fine touch, and it
--                 would look plausible enough to survive.
-- =============================================================================

create table if not exists pl_standings (
  club            text primary key,
  position        integer not null,
  played          integer not null default 0,
  won             integer not null default 0,
  drawn           integer not null default 0,
  lost            integer not null default 0,
  goals_for       integer not null default 0,
  goals_against   integer not null default 0,
  goal_difference integer not null default 0,
  points          integer not null default 0,
  crest           text,
  updated_at      timestamptz not null default now()
);

-- No foreign key to clubs(name), deliberately. The two are filled by different
-- feeds on different schedules, and a promoted side can appear in one before
-- the other. A constraint here would turn "the table arrived first" into a
-- failed sync rather than a row that resolves itself fifteen minutes later.

alter table pl_standings enable row level security;
create policy pl_standings_read on pl_standings
  for select to anon, authenticated using (true);
revoke all on pl_standings from authenticated, anon;
grant select on pl_standings to anon, authenticated;

-- -----------------------------------------------------------------------------
-- Recent form, from results we already hold.
--
-- Most recent match FIRST, so the string reads left to right as "latest, then
-- older" — the way every form guide on television does.
-- -----------------------------------------------------------------------------
create or replace view club_form
with (security_invoker = true) as
with results as (
  select home as club, kickoff,
         case when home_score > away_score then 'W'
              when home_score = away_score then 'D'
              else 'L' end as r
    from matches
   where status = 'finished' and home_score is not null and away_score is not null
  union all
  select away, kickoff,
         case when away_score > home_score then 'W'
              when away_score = home_score then 'D'
              else 'L' end
    from matches
   where status = 'finished' and home_score is not null and away_score is not null
),
ranked as (
  select club, r, row_number() over (partition by club order by kickoff desc) as n
    from results
)
select club,
       string_agg(r, '' order by n) as form,
       count(*)::integer            as games
  from ranked
 where n <= 5
 group by club;

comment on view club_form is
  'Last five results per club, most recent character first. Derived from finished matches, not from the feed.';

grant select on club_form to anon, authenticated;

-- -----------------------------------------------------------------------------
-- Refresh clock, same shape as the odds one in 0021.
--
-- Half-hourly. The table only moves when a match finishes, and football-data
-- allows ten calls a minute, so this is nowhere near any limit — the interval
-- exists to keep the sync tick cheap, not to ration anything.
-- -----------------------------------------------------------------------------
alter table settings add column if not exists standings_refreshed_at timestamptz;

create or replace function standings_due()
returns boolean
language sql
stable
as $$
  select coalesce(
    (select standings_refreshed_at from settings) < now() - interval '30 minutes',
    true);
$$;

create or replace function mark_standings_refreshed()
returns void
language sql
security definer
set search_path = public
as $$
  update settings set standings_refreshed_at = now();
$$;

-- -----------------------------------------------------------------------------
-- Apply a table.
--
-- Replaces rather than merges: at the end of a season clubs are relegated, and
-- a merge would leave last year's bottom three sitting in the table for ever.
-- The delete is scoped to clubs absent from THIS payload, so an empty or
-- malformed response cannot empty the table — it returns 0 and changes nothing.
-- -----------------------------------------------------------------------------
create or replace function sync_standings(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_in integer; v_result jsonb;
begin
  select count(*) into v_in from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb));
  if v_in = 0 then
    return jsonb_build_object('received', 0, 'applied', 0, 'removed', 0);
  end if;

  with incoming as (
    select nullif(x->>'club','')                as club,
           (x->>'position')::integer            as position,
           coalesce((x->>'played')::integer, 0) as played,
           coalesce((x->>'won')::integer, 0)    as won,
           coalesce((x->>'drawn')::integer, 0)  as drawn,
           coalesce((x->>'lost')::integer, 0)   as lost,
           coalesce((x->>'goals_for')::integer, 0)     as goals_for,
           coalesce((x->>'goals_against')::integer, 0) as goals_against,
           coalesce((x->>'points')::integer, 0) as points,
           nullif(x->>'crest','')               as crest
      from jsonb_array_elements(p_rows) x
     where nullif(x->>'club','') is not null
       and (x->>'position') is not null
  ),
  upserted as (
    insert into pl_standings as s
      (club, position, played, won, drawn, lost,
       goals_for, goals_against, goal_difference, points, crest, updated_at)
    select club, position, played, won, drawn, lost,
           goals_for, goals_against, goals_for - goals_against, points, crest, now()
      from incoming
    on conflict (club) do update set
      position = excluded.position, played = excluded.played,
      won = excluded.won, drawn = excluded.drawn, lost = excluded.lost,
      goals_for = excluded.goals_for, goals_against = excluded.goals_against,
      goal_difference = excluded.goal_difference, points = excluded.points,
      -- coalesce, so a payload without a crest never blanks a stored one
      crest = coalesce(excluded.crest, s.crest),
      updated_at = now()
    returning 1
  ),
  removed as (
    delete from pl_standings
     where club not in (select club from incoming)
    returning 1
  )
  select jsonb_build_object(
           'received', (select count(*) from incoming),
           'applied',  (select count(*) from upserted),
           'removed',  (select count(*) from removed)
         ) into v_result;
  return v_result;
end;
$$;

revoke execute on function sync_standings(jsonb), mark_standings_refreshed()
  from authenticated, anon, public;


-- ###########################################################################
-- ## 0024_kickoff_confirmations.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0024 — stop announcing kickoff CONFIRMATIONS as fixture moves
--
-- What went wrong. football-data.org publishes a fixture as soon as the round
-- is drawn, months ahead, with utcDate set to midnight UTC — a placeholder,
-- because the league has not picked a time yet. Weeks later the broadcasters
-- choose, and every match in that round gets its real time at once.
--
-- 0018 saw ten kickoffs jump by fifteen hours in one sync and reported ten
-- fixture moves. All ten said "Still GW9 — check whether it belongs there",
-- which is advice about a problem that did not exist: nothing had moved, the
-- times had simply been announced.
--
-- Picks were never at risk — clear_moved_match() only runs when the GAMEWEEK
-- changes, and it did not — but ten push notifications a round, eight times a
-- season, trains an admin to ignore the one message that does matter.
--
-- Two changes:
--   1. A change away from a placeholder, in the same gameweek, is a
--      confirmation. It is not logged and not announced.
--   2. What survives is judged against the rest of its gameweek, so the alert
--      can say whether the new date is actually out of place instead of asking
--      the admin to check every time.
-- =============================================================================

/**
 * Is this kickoff a placeholder rather than a real time?
 *
 * Midnight UTC is 1am in Britain in summer and midnight in winter. The Premier
 * League has never kicked off at either. A fixture sitting at exactly 00:00:00Z
 * is one whose time has not been set.
 */
create or replace function kickoff_unconfirmed(p_kickoff timestamptz)
returns boolean
language sql
immutable
as $$
  select p_kickoff is not null
     and (p_kickoff at time zone 'UTC')::time = time '00:00:00';
$$;

comment on function kickoff_unconfirmed(timestamptz) is
  'True for football-data.org''s midnight-UTC placeholder, used before a kickoff time is announced.';

-- -----------------------------------------------------------------------------
-- sync_matches(): identical to 0018 apart from one clause in `changed`.
-- -----------------------------------------------------------------------------
create or replace function sync_matches(p_matches jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  with incoming as (
    select
      x->>'external_id'                    as external_id,
      (x->>'gameweek')::integer            as gameweek,
      x->>'home'                           as home,
      x->>'away'                           as away,
      nullif(x->>'home_logo','')           as home_logo,
      nullif(x->>'away_logo','')           as away_logo,
      (x->>'kickoff')::timestamptz         as kickoff,
      nullif(x->>'home_score','')::integer as home_score,
      nullif(x->>'away_score','')::integer as away_score,
      map_feed_status(x->>'status')        as status
    from jsonb_array_elements(p_matches) x
    where x->>'external_id' is not null
      and x->>'gameweek'    is not null
      and x->>'kickoff'     is not null
  ),
  resolved as (
    select i.*, l.id as league_id
      from incoming i
      join leagues l on i.gameweek between l.first_gw and l.last_gw
  ),
  changed as (
    select m.id as match_id, m.gameweek as old_gw, r.gameweek as new_gw,
           m.kickoff as old_kick, r.kickoff as new_kick
      from matches m
      join resolved r on r.external_id = m.external_id
     where m.status <> 'finished'
       and m.kickoff > now()
       and ( abs(extract(epoch from (r.kickoff - m.kickoff)))
               >= extract(epoch from schedule_change_threshold())
          or (not m.gameweek_pinned and r.gameweek is distinct from m.gameweek) )
       -- The new clause. Leaving a placeholder for a real time, in the same
       -- gameweek, is the league announcing a kickoff — not moving a fixture.
       -- A gameweek change still gets through, because that one clears picks
       -- and the admin has to know.
       and not ( kickoff_unconfirmed(m.kickoff)
                 and r.gameweek is not distinct from m.gameweek )
  ),
  logged as (
    insert into match_changes
      (match_id, old_kickoff, new_kickoff, old_gameweek, new_gameweek)
    select match_id, old_kick,
           case when new_kick is null then old_kick else new_kick end,
           old_gw,
           case when new_gw is null then old_gw else new_gw end
      from changed
    returning id
  ),
  moving as (
    select m.id as match_id, m.gameweek as old_gameweek
      from matches m
      join resolved r on r.external_id = m.external_id
     where not m.gameweek_pinned
       and r.gameweek is distinct from m.gameweek
  ),
  cleared as (
    select mv.match_id, clear_moved_match(mv.match_id, mv.old_gameweek) as result
      from moving mv
  ),
  ins as (
    insert into matches as m
      (league_id, external_id, gameweek, home, away,
       home_logo, away_logo, kickoff, home_score, away_score, status)
    select league_id, external_id, gameweek, home, away,
           home_logo, away_logo, kickoff, home_score, away_score, status
      from resolved
    on conflict (external_id) do update set
      league_id  = case when m.gameweek_pinned then m.league_id else excluded.league_id end,
      gameweek   = case when m.gameweek_pinned then m.gameweek  else excluded.gameweek  end,
      home       = excluded.home,
      away       = excluded.away,
      home_logo  = coalesce(excluded.home_logo,  m.home_logo),
      away_logo  = coalesce(excluded.away_logo,  m.away_logo),
      kickoff    = excluded.kickoff,
      home_score = coalesce(excluded.home_score, m.home_score),
      away_score = coalesce(excluded.away_score, m.away_score),
      status     = excluded.status
    returning (xmax = 0) as was_insert
  ),
  agg as (
    select count(*)                                as applied,
           count(*) filter (where was_insert)      as inserted,
           count(*) filter (where not was_insert)  as updated
      from ins
  )
  select jsonb_build_object(
           'received',           (select count(*) from incoming),
           'applied',            (select applied  from agg),
           'inserted',           (select inserted from agg),
           'updated',            (select updated  from agg),
           'unmatched_gameweek', (select count(*) from incoming i
                                   where not exists (select 1 from leagues l
                                     where i.gameweek between l.first_gw and l.last_gw)),
           'rescheduled',        (select count(*) from logged),
           'moved_gameweek',     (select count(*) from moving),
           'picks_cleared',      (select coalesce(sum((result->>'predictions_cleared')::int), 0)
                                    from cleared),
           'chips_dropped',      (select coalesce(sum((result->>'chips_cleared')::int), 0)
                                    from cleared)
         ) into v_result;
  return v_result;
end;
$$;

revoke execute on function sync_matches(jsonb) from authenticated, anon, public;

-- -----------------------------------------------------------------------------
-- claim_announcements(): each schedule alert now carries whether the new date
-- is actually out of step with the rest of its gameweek.
--
-- Three days of slack either side, because a normal Premier League round runs
-- Friday night to Monday night and a Monday game is not misfiled. Anything
-- outside that genuinely is worth a look.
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
  v_schedule jsonb;
  v_total    int;
begin
  with claimed as (
    update players set announced_at = now()
     where announced_at is null and pending_delete_at is null
    returning username, full_name, created_at
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'username', username, 'full_name', full_name, 'joined_at', created_at
         ) order by created_at), '[]'::jsonb)
    into v_signups from claimed;

  select count(*) into v_total from players where pending_delete_at is null;

  with claimed as (
    update league_entries le set paid_announced_at = now()
     where le.paid and le.paid_announced_at is null
       and exists (select 1 from players p
                    where p.id = le.player_id and p.pending_delete_at is null)
    returning le.player_id, le.league_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'username', p.username, 'full_name', p.full_name, 'league', l.name,
           'paid_count', cnt.paid_count,
           'pot', l.entry_fee * cnt.paid_count,
           'prize_money', floor(l.entry_fee * cnt.paid_count
                                * (100 - (select admin_pc from prize_split where id)) / 100.0)
         ) order by p.username), '[]'::jsonb)
    into v_payments
    from claimed c
    join players p on p.id = c.player_id
    join leagues l on l.id = c.league_id
    cross join lateral (
      select count(*) as paid_count from league_entries le2
       where le2.league_id = c.league_id and le2.paid
    ) cnt;

  with claimed as (
    update match_changes set announced_at = now()
     where announced_at is null
    returning match_id, old_kickoff, new_kickoff, old_gameweek, new_gameweek
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'match',        m.home || ' v ' || m.away,
           'old_kickoff',  c.old_kickoff,
           'new_kickoff',  c.new_kickoff,
           'old_gameweek', c.old_gameweek,
           'new_gameweek', c.new_gameweek,
           'league',       l.name,
           'gameweek_changed', c.old_gameweek is distinct from c.new_gameweek,
           -- Out of step with the rest of its gameweek? Null when it is the
           -- only match in there, because there is nothing to be out of step
           -- with and "unknown" must not read as "fine".
           'outlier',      case
                             when gw.first_k is null then null
                             else c.new_kickoff < gw.first_k - interval '3 days'
                               or c.new_kickoff > gw.last_k  + interval '3 days'
                           end
         ) order by c.new_kickoff), '[]'::jsonb)
    into v_schedule
    from claimed c
    join matches m on m.id = c.match_id
    join leagues l on l.id = m.league_id
    cross join lateral (
      select min(o.kickoff) as first_k, max(o.kickoff) as last_k
        from matches o
       where o.league_id = m.league_id
         and o.gameweek  = m.gameweek
         and o.id <> m.id
    ) gw;

  return jsonb_build_object(
    'signups', v_signups, 'payments', v_payments, 'schedule', v_schedule,
    'total_players', v_total
  );
end;
$$;

revoke execute on function claim_announcements() from authenticated, anon, public;

-- -----------------------------------------------------------------------------
-- Drain the backlog quietly.
--
-- Anything already queued that was only ever a kickoff confirmation is marked
-- as announced without being sent. Without this, the next sync tick delivers
-- the exact flood this migration exists to prevent.
-- -----------------------------------------------------------------------------
update match_changes
   set announced_at = now()
 where announced_at is null
   and old_gameweek = new_gameweek
   and kickoff_unconfirmed(old_kickoff);


-- ###########################################################################
-- ## 0025_league_pot.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0025 — one definition of the pot
--
-- The leaderboard was working the prize pool out for itself: entry fee times
-- the number of rows in the standings table. But standings starts from
-- league_entries with no `paid` filter, so it lists everyone who has JOINED —
-- and league_payouts() has always counted only those who have PAID.
--
-- So the headline figure was larger than the money that exists, every prize
-- underneath it was proportionally overstated, and the discrepancy grew with
-- every player who signed up and had not yet paid. On a ₹500 league with four
-- unpaid entries the leaderboard promised ₹2,000 that nobody had handed over.
--
-- This is the same mistake the prize percentages made in 0019 — a number the
-- database owns, restated in the client — so it gets the same fix: the pot is
-- asked for, not recomputed.
-- =============================================================================

/**
 * The pot, and the two counts behind it.
 *
 * entered is returned alongside paid deliberately. "12 paid" on its own cannot
 * be checked; "12 of 15 paid" tells the admin there are three people to chase
 * and tells everyone else why the pot is smaller than the group.
 *
 * Not SECURITY DEFINER. entries_read already lets any signed-in player see the
 * entry rows, so this needs no elevation — and a definer function returning
 * counts is one careless edit away from returning more than counts.
 */
create or replace function league_pot(p_league_id bigint)
returns table (
  entry_fee integer,
  paid      integer,
  entered   integer,
  pot       integer
)
language sql
stable
as $$
  select l.entry_fee,
         count(*) filter (where le.paid)::integer,
         count(le.player_id)::integer,
         (l.entry_fee * count(*) filter (where le.paid))::integer
    from leagues l
    left join league_entries le on le.league_id = l.id
    left join players p on p.id = le.player_id and p.pending_delete_at is null
   where l.id = p_league_id
     and (le.player_id is null or p.id is not null)
   group by l.entry_fee;
$$;

comment on function league_pot(bigint) is
  'Entry fee, paid count, entered count and the pot. The one place the pot is calculated for display; league_payouts() computes the same figure the same way for the money itself.';

grant execute on function league_pot(bigint) to authenticated;


-- ###########################################################################
-- ## 0026_club_backdrops.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0026 — the club backdrop, and a URL that cannot break out
--
-- Two things at once, because they are the same problem.
--
-- 1. clubs.backdrop holds a picture of the club's ground, shown behind the
--    welcome card and the profile header of anyone who supports them.
--
-- 2. That URL — and players.profile_background, which has been there since
--    0006 — is interpolated straight into a CSS url(...) in the browser.
--
-- The second is why this migration is longer than it looks. profile_background
-- is player-writable (0009 granted it) and the profile page renders it for
-- OTHER people. So a player could put anything in that column and have it
-- evaluated as CSS on a hundred other screens: closing the url() early to
-- inject further declarations, or simply pointing at a server they control and
-- collecting everyone's IP address as the page loads. Neither is exotic; both
-- follow from "a string the user chose ends up inside a stylesheet".
--
-- So the check lives in the database, on both columns, where a refactor in the
-- client cannot lose it.
-- =============================================================================

/**
 * Is this something we are willing to put inside url(...)?
 *
 * Deliberately strict rather than clever. https only — no data: (which can
 * carry a whole SVG, and an SVG can carry script), no javascript:, no
 * protocol-relative //evil.example. No whitespace, quotes, parentheses,
 * backslashes or angle brackets, because every one of those is a way to end
 * the url() early or start something else.
 *
 * A legitimate image URL needs none of them; a percent-encoded one still
 * works. Anything rejected here is a URL somebody should look at twice.
 */
create or replace function safe_image_url(p_url text)
returns boolean
language sql
immutable
as $$
  select p_url is null
      or (   p_url like 'https://%'
         and p_url !~ '[[:space:]"''()\\<>{}]'
         and length(p_url) between 12 and 500);
$$;

comment on function safe_image_url(text) is
  'True for a URL safe to interpolate into a CSS url(). https only, no characters that could terminate the url() or start a new declaration.';

-- ── the backdrop itself ──────────────────────────────────────────────────────

alter table clubs
  add column if not exists backdrop        text,
  add column if not exists backdrop_credit text;

comment on column clubs.backdrop is
  'Picture of the club''s ground, shown behind the welcome card and profile header. Null renders exactly as the card did before — a missing image is not a broken card.';
comment on column clubs.backdrop_credit is
  'Photographer and licence. CC BY and CC BY-SA REQUIRE this to be displayed; it is not decoration.';

alter table clubs drop constraint if exists clubs_backdrop_safe;
alter table clubs add constraint clubs_backdrop_safe check (safe_image_url(backdrop));

-- refresh_clubs() in 0020 only ever writes name and crest, so a sync cannot
-- wipe a backdrop. Nothing to change there — noted because it is the obvious
-- worry and the answer is not obvious from here.

-- ── retro-fitting the check onto profile_background ──────────────────────────
--
-- Clear anything already stored that would not pass, THEN add the constraint.
-- The other order fails on the first bad row and leaves the column unprotected.
update players
   set profile_background = null
 where profile_background is not null
   and not safe_image_url(profile_background);

alter table players drop constraint if exists players_background_safe;
alter table players add constraint players_background_safe
  check (safe_image_url(profile_background));

-- ── setting one ──────────────────────────────────────────────────────────────

/**
 * Admin-only. Validates before writing, so a bad URL is a clear error at the
 * moment somebody pastes it rather than a card that silently renders nothing.
 */
create or replace function admin_set_club_backdrop(
  p_club text, p_url text, p_credit text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_url text := nullif(trim(p_url), '');
begin
  if not is_admin() then
    raise exception 'Admins only';
  end if;
  if not safe_image_url(v_url) then
    raise exception 'That is not a usable image address. It has to start with https:// and contain no spaces or quotes.';
  end if;

  update clubs
     set backdrop = v_url,
         backdrop_credit = nullif(trim(p_credit), ''),
         updated_at = now()
   where name = p_club;

  if not found then
    raise exception 'There is no club called %', p_club;
  end if;
end;
$$;

grant execute on function admin_set_club_backdrop(text, text, text) to authenticated;

-- Players read the columns through the existing table grant from 0020; nothing
-- but the function above may write them.
revoke update (backdrop, backdrop_credit) on clubs from authenticated, anon;


-- ###########################################################################
-- ## 0027_signups_open.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0027 — close signups, properly
--
-- Supabase's own "allow new users to sign up" toggle stops accounts being
-- created, but the app cannot see it. The player fills in a username, a full
-- name, a PIN, confirms the PIN, and only then gets an error — four screens of
-- work to be told the door was shut before they started.
--
-- So the state lives here instead, as one flag with two jobs:
--
--   the SIGNUP PAGE reads it, through signups_open(), and shows a closed
--   screen instead of the form
--
--   the auth.users TRIGGER enforces it, so a direct API call fails too — the
--   page is a courtesy, not the lock
--
-- One source of truth. Flipping it needs no deploy and no dashboard.
-- =============================================================================

alter table settings
  add column if not exists signups_open boolean not null default true;

comment on column settings.signups_open is
  'False closes registration: the signup page shows a closed screen and handle_new_user() refuses. Reopen before a new league.';

/**
 * One bit, for a visitor with no session.
 *
 * SECURITY DEFINER because settings is not readable by anon — and should stay
 * that way, since it also holds the UPI details. This exposes whether the door
 * is open and nothing else.
 */
create or replace function signups_open()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select signups_open from settings), true);
$$;

grant execute on function signups_open() to anon, authenticated;

-- -----------------------------------------------------------------------------
-- The lock itself.
--
-- Identical to 0006 apart from the guard. This runs AFTER INSERT on auth.users
-- inside the same transaction, so raising here rolls the auth user back — no
-- orphaned login is left behind by a refused signup, exactly as a rejected
-- username already behaves.
-- -----------------------------------------------------------------------------
create or replace function handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if not coalesce((select signups_open from public.settings), true) then
    raise exception 'Entries are closed — this league has already started.'
      using errcode = '42501';
  end if;

  insert into public.players (id, username, full_name)
  values (
    new.id,
    new.raw_user_meta_data->>'username',
    nullif(new.raw_user_meta_data->>'full_name','')
  );
  return new;
exception
  when unique_violation then
    raise exception 'That username is already taken.' using errcode = '23505';
  when check_violation then
    raise exception 'That username or name is not allowed.' using errcode = '23514';
end;
$$;

/** Open or close registration. Admin only, and it takes effect immediately. */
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
  update settings set signups_open = coalesce(p_open, true);
  return (select signups_open from settings);
end;
$$;

grant execute on function admin_set_signups(boolean) to authenticated;


-- ###########################################################################
-- ## 0028_gameweek_upsets.sql
-- ###########################################################################

-- =============================================================================
-- Migration 0028 — upset of the gameweek
--
-- The result the market least expected, and who called it.
--
-- This is only possible because sync_odds() refuses to touch a match once it
-- has kicked off (0021). Whatever price is stored is therefore the last one
-- offered BEFORE the game — which is the only price that means anything here.
-- Had the feed kept updating through the match, every stored probability would
-- have drifted toward the actual result and every week's "upset" would have
-- been whichever game finished most recently.
--
-- The margin is stripped out the same way the odds bar does it: 1/price for
-- each outcome, divided by their sum. So the three chances add to 100 and the
-- number shown to a player is the same number used to pick the winner here.
-- =============================================================================

create or replace view gameweek_upsets
with (security_invoker = true) as
with played as (
  select m.id as match_id, m.league_id, m.gameweek,
         m.home, m.away, m.home_logo, m.away_logo,
         m.home_score, m.away_score, m.kickoff,
         case when m.home_score > m.away_score then 'home'
              when m.home_score = m.away_score then 'draw'
              else 'away' end                                    as outcome,
         -- the market's price for what actually happened
         case when m.home_score > m.away_score then m.odds_home
              when m.home_score = m.away_score then m.odds_draw
              else m.odds_away end                               as winning_price,
         (1/m.odds_home + 1/m.odds_draw + 1/m.odds_away)         as overround
    from matches m
   where m.status = 'finished'
     and m.home_score is not null and m.away_score is not null
     and m.odds_home is not null
),
scored as (
  select p.*,
         round(100.0 / p.winning_price / p.overround, 1) as chance_pc
    from played p
),
ranked as (
  select distinct on (league_id, gameweek) *
    from scored
   order by league_id, gameweek, chance_pc asc, kickoff desc
)
select r.league_id, r.gameweek, r.match_id,
       r.home, r.away, r.home_logo, r.away_logo,
       r.home_score, r.away_score, r.outcome, r.chance_pc,
       -- Everyone who got the OUTCOME right. Not the scoreline: calling a 3-0
       -- shock 2-0 is still calling the shock.
       coalesce((
         select array_agg(pl.username order by pl.username)
           from predictions pr
           join players pl on pl.id = pr.player_id
          where pr.match_id = r.match_id
            and pl.pending_delete_at is null
            and case when pr.home_score > pr.away_score then 'home'
                     when pr.home_score = pr.away_score then 'draw'
                     else 'away' end = r.outcome
       ), '{}')                                          as callers,
       -- and the smaller club: those who had the exact score
       coalesce((
         select array_agg(pl.username order by pl.username)
           from predictions pr
           join players pl on pl.id = pr.player_id
          where pr.match_id = r.match_id
            and pl.pending_delete_at is null
            and pr.home_score = r.home_score
            and pr.away_score = r.away_score
       ), '{}')                                          as exact_callers,
       -- Whether the round is actually over, so the client can decide between
       -- "upset so far" and "upset of the gameweek".
       not exists (
         select 1 from matches m2
          where m2.league_id = r.league_id
            and m2.gameweek  = r.gameweek
            and m2.status <> 'finished'
       )                                                  as gameweek_complete
  from ranked r;

comment on view gameweek_upsets is
  'The finished match in each gameweek whose actual result the market rated least likely, with the players who called it. Depends on sync_odds() never repricing a match after kickoff.';

grant select on gameweek_upsets to authenticated;


-- ## 0029_upsets_must_be_upsets.sql

-- =============================================================================
-- Migration 0029 — an upset has to actually be an upset
--
-- 0028 picked the finished match in each gameweek whose result the market
-- rated least likely, and stopped there. Nothing required that result to have
-- been unlikely in absolute terms — only that it was the least likely of the
-- ones available. So in a gameweek where few matches are both finished and
-- priced, the ranking has almost nothing to choose between, and the card
-- happily crowned Crystal Palace 1-4 Man City at 58.5% as the "biggest shock":
-- City were the favourites and City won. That is the opposite of a shock.
--
-- The fix is a floor, and the honest floor is not a percentage I pick. It is
-- the market's own favourite: a result is only a shock if the outcome that
-- happened was NOT the one the bookmakers rated most likely. Shortest price
-- wins their vote, so `winning_price > least(the three)` is exactly "the
-- market got it wrong", and it needs no magic number — a 34% outcome in a
-- 34/33/33 match still qualifies, while a 45% favourite in a 45/30/25 match
-- correctly does not.
--
-- Consequence worth stating: a gameweek in which every favourite held serve
-- now returns no row at all, and the card disappears. That is correct. Some
-- weeks nothing surprising happens, and saying so beats promoting the least
-- boring result to an upset it never was.
-- =============================================================================

create or replace view gameweek_upsets
with (security_invoker = true) as
with played as (
  select m.id as match_id, m.league_id, m.gameweek,
         m.home, m.away, m.home_logo, m.away_logo,
         m.home_score, m.away_score, m.kickoff,
         case when m.home_score > m.away_score then 'home'
              when m.home_score = m.away_score then 'draw'
              else 'away' end                                    as outcome,
         -- the market's price for what actually happened
         case when m.home_score > m.away_score then m.odds_home
              when m.home_score = m.away_score then m.odds_draw
              else m.odds_away end                               as winning_price,
         -- and the shortest price on the board: the market's favourite
         least(m.odds_home, m.odds_draw, m.odds_away)            as favourite_price,
         (1/m.odds_home + 1/m.odds_draw + 1/m.odds_away)         as overround
    from matches m
   where m.status = 'finished'
     and m.home_score is not null and m.away_score is not null
     and m.odds_home is not null
),
scored as (
  select p.*,
         round(100.0 / p.winning_price / p.overround, 1) as chance_pc
    from played p
   -- The floor. Strictly greater, so a match where the winning outcome shares
   -- the shortest price is not an upset either — the market had it joint-top.
   where p.winning_price > p.favourite_price
),
ranked as (
  select distinct on (league_id, gameweek) *
    from scored
   order by league_id, gameweek, chance_pc asc, kickoff desc
)
select r.league_id, r.gameweek, r.match_id,
       r.home, r.away, r.home_logo, r.away_logo,
       r.home_score, r.away_score, r.outcome, r.chance_pc,
       -- Everyone who got the OUTCOME right. Not the scoreline: calling a 3-0
       -- shock 2-0 is still calling the shock.
       coalesce((
         select array_agg(pl.username order by pl.username)
           from predictions pr
           join players pl on pl.id = pr.player_id
          where pr.match_id = r.match_id
            and pl.pending_delete_at is null
            and case when pr.home_score > pr.away_score then 'home'
                     when pr.home_score = pr.away_score then 'draw'
                     else 'away' end = r.outcome
       ), '{}')                                          as callers,
       -- and the smaller club: those who had the exact score
       coalesce((
         select array_agg(pl.username order by pl.username)
           from predictions pr
           join players pl on pl.id = pr.player_id
          where pr.match_id = r.match_id
            and pl.pending_delete_at is null
            and pr.home_score = r.home_score
            and pr.away_score = r.away_score
       ), '{}')                                          as exact_callers,
       -- Whether the round is actually over, so the client can decide between
       -- "upset so far" and "upset of the gameweek".
       not exists (
         select 1 from matches m2
          where m2.league_id = r.league_id
            and m2.gameweek  = r.gameweek
            and m2.status <> 'finished'
       )                                                  as gameweek_complete
  from ranked r;

comment on view gameweek_upsets is
  'The finished match in each gameweek whose actual result the market rated least likely, among results that beat the market favourite. A gameweek where every favourite won returns no row.';

grant select on gameweek_upsets to authenticated;


-- ## 0030_no_unfinishing.sql

-- =============================================================================
-- Migration 0030 — a lagging feed may not un-finish a match
--
-- Symptom: Saturday's four matches carried real scores but a status of
-- 'scheduled'. recalculate_scores() only scores matches with
-- status = 'finished', so nobody's points moved, and gameweek_upsets ignored
-- them too, which is why the upset card sat on Friday's fixture all weekend.
--
-- Cause: an asymmetry in sync_matches()'s ON CONFLICT list. The score merge
-- was additive —
--     home_score = coalesce(excluded.home_score, m.home_score)
-- so a tick that arrives without a score leaves the stored one alone. The
-- status merge was not —
--     status = excluded.status
-- so the same tick happily wrote 'scheduled' over 'finished'. Whenever the
-- ESPN fallback (or an admin) supplied a result before football-data.org
-- caught up, the next fifteen-minute tick reverted the status and kept the
-- score. And it stayed that way: the ESPN path only writes where the existing
-- score is null, so once a score was in place nothing re-asserted finality.
--
-- This migration makes the two merges agree, and repairs the rows already
-- stuck in that state.
-- =============================================================================

create or replace function sync_matches(p_matches jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  with incoming as (
    select
      x->>'external_id'                    as external_id,
      (x->>'gameweek')::integer            as gameweek,
      x->>'home'                           as home,
      x->>'away'                           as away,
      nullif(x->>'home_logo','')           as home_logo,
      nullif(x->>'away_logo','')           as away_logo,
      (x->>'kickoff')::timestamptz         as kickoff,
      nullif(x->>'home_score','')::integer as home_score,
      nullif(x->>'away_score','')::integer as away_score,
      map_feed_status(x->>'status')        as status
    from jsonb_array_elements(p_matches) x
    where x->>'external_id' is not null
      and x->>'gameweek'    is not null
      and x->>'kickoff'     is not null
  ),
  resolved as (
    select i.*, l.id as league_id
      from incoming i
      join leagues l on i.gameweek between l.first_gw and l.last_gw
  ),
  changed as (
    select m.id as match_id, m.gameweek as old_gw, r.gameweek as new_gw,
           m.kickoff as old_kick, r.kickoff as new_kick
      from matches m
      join resolved r on r.external_id = m.external_id
     where m.status <> 'finished'
       and m.kickoff > now()
       and ( abs(extract(epoch from (r.kickoff - m.kickoff)))
               >= extract(epoch from schedule_change_threshold())
          or (not m.gameweek_pinned and r.gameweek is distinct from m.gameweek) )
       -- The new clause. Leaving a placeholder for a real time, in the same
       -- gameweek, is the league announcing a kickoff — not moving a fixture.
       -- A gameweek change still gets through, because that one clears picks
       -- and the admin has to know.
       and not ( kickoff_unconfirmed(m.kickoff)
                 and r.gameweek is not distinct from m.gameweek )
  ),
  logged as (
    insert into match_changes
      (match_id, old_kickoff, new_kickoff, old_gameweek, new_gameweek)
    select match_id, old_kick,
           case when new_kick is null then old_kick else new_kick end,
           old_gw,
           case when new_gw is null then old_gw else new_gw end
      from changed
    returning id
  ),
  moving as (
    select m.id as match_id, m.gameweek as old_gameweek
      from matches m
      join resolved r on r.external_id = m.external_id
     where not m.gameweek_pinned
       and r.gameweek is distinct from m.gameweek
  ),
  cleared as (
    select mv.match_id, clear_moved_match(mv.match_id, mv.old_gameweek) as result
      from moving mv
  ),
  ins as (
    insert into matches as m
      (league_id, external_id, gameweek, home, away,
       home_logo, away_logo, kickoff, home_score, away_score, status)
    select league_id, external_id, gameweek, home, away,
           home_logo, away_logo, kickoff, home_score, away_score, status
      from resolved
    on conflict (external_id) do update set
      league_id  = case when m.gameweek_pinned then m.league_id else excluded.league_id end,
      gameweek   = case when m.gameweek_pinned then m.gameweek  else excluded.gameweek  end,
      home       = excluded.home,
      away       = excluded.away,
      home_logo  = coalesce(excluded.home_logo,  m.home_logo),
      away_logo  = coalesce(excluded.away_logo,  m.away_logo),
      kickoff    = excluded.kickoff,
      home_score = coalesce(excluded.home_score, m.home_score),
      away_score = coalesce(excluded.away_score, m.away_score),
      -- THE FIX. `home_score` above is additive — coalesce keeps a score the
      -- feed has momentarily stopped sending. `status` was not, so a tick
      -- where football-data.org still reported TIMED overwrote a 'finished'
      -- straight back to 'scheduled' while the score stayed put. That is
      -- exactly the state four of Saturday's matches were stuck in: a real
      -- score, a status of 'scheduled', and therefore invisible to
      -- recalculate_scores(), which only looks at finished matches.
      --
      -- It stuck rather than self-healing because the ESPN fallback only
      -- writes where the existing score is null, so once a score was present
      -- nothing would ever assert finality again.
      --
      -- A finished match may still be un-finished by a decision — postponed,
      -- suspended, cancelled, all of which map to 'postponed'. What it may no
      -- longer do is drift backwards because a feed is lagging.
      status     = case
                     when m.status = 'finished' and excluded.status <> 'postponed'
                       then m.status
                     else excluded.status
                   end
    returning (xmax = 0) as was_insert
  ),
  agg as (
    select count(*)                                as applied,
           count(*) filter (where was_insert)      as inserted,
           count(*) filter (where not was_insert)  as updated
      from ins
  )
  select jsonb_build_object(
           'received',           (select count(*) from incoming),
           'applied',            (select applied  from agg),
           'inserted',           (select inserted from agg),
           'updated',            (select updated  from agg),
           'unmatched_gameweek', (select count(*) from incoming i
                                   where not exists (select 1 from leagues l
                                     where i.gameweek between l.first_gw and l.last_gw)),
           'rescheduled',        (select count(*) from logged),
           'moved_gameweek',     (select count(*) from moving),
           'picks_cleared',      (select coalesce(sum((result->>'predictions_cleared')::int), 0)
                                    from cleared),
           'chips_dropped',      (select coalesce(sum((result->>'chips_cleared')::int), 0)
                                    from cleared)
         ) into v_result;
  return v_result;
end;
$$;

revoke execute on function sync_matches(jsonb) from authenticated, anon, public;


-- -----------------------------------------------------------------------------
-- Repair the rows already stranded.
--
-- A match whose kickoff was hours ago and which carries both scores is
-- finished by any reading; the only reason it says 'scheduled' is the bug
-- above. Three hours is comfortably longer than a match plus stoppages, so
-- this cannot catch a game that is genuinely still being played — and 'live'
-- and 'postponed' rows are left alone regardless.
-- -----------------------------------------------------------------------------
update matches
   set status = 'finished'
 where status = 'scheduled'
   and home_score is not null
   and away_score is not null
   and kickoff < now() - interval '3 hours';

-- and put the points right, for every league, now rather than on the next tick
select recalculate_scores(id) from leagues;


-- ## 0031_guest_view.sql

-- =============================================================================
-- Migration 0031 — a read-only guest view of the league
--
-- So the league can be shown to someone without an account: the standings, the
-- pot, the upset of the gameweek and the real Premier League table, and
-- nothing else.
--
-- What a guest deliberately CANNOT see, and why:
--
--   players.full_name     — the group signed up to a WhatsApp league, not to
--                           having their legal names on the public internet.
--                           Usernames are handles they chose; names are not.
--   league_entries.paid   — who owes money is between them and the admin. The
--                           aggregate ("27 paid") is fine; the row is not.
--   sidelines             — a private channel between friends.
--   predictions           — except where a finished match already made them
--                           public, which is what the upset card shows.
--   settings              — holds the admin's UPI id.
--   players               — the table itself stays unreachable.
--
-- Every guest-facing object below is a plain view owned by the migration
-- runner, NOT security_invoker. That is the mechanism: permission on the
-- underlying tables is checked as the view's owner, so anon never needs — and
-- never gets — a grant on players, leagues or standings themselves. The view
-- is the entire surface, and it exposes exactly the columns listed here.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- The league itself. Entry fee included: it is quoted on the rules page, which
-- has been public since the beginning.
-- -----------------------------------------------------------------------------
create or replace view public_leagues as
select id, slug, name, sequence, first_gw, last_gw, status, starts_at, ends_at, entry_fee
  from leagues;

comment on view public_leagues is
  'Leagues, for signed-out visitors. Same columns the app already shows a player.';

-- -----------------------------------------------------------------------------
-- The standings, minus the two columns a stranger has no business seeing.
--
-- player_id goes too. It is not secret, but handing out the id of every player
-- is handing out the deep link to their profile, and profiles are not public.
-- -----------------------------------------------------------------------------
create or replace view public_standings as
select league_id, username, club, club_crest,
       points, exact_scores, correct_outcomes, joker_points, wildcard_saves,
       picks_made, rank, ordering
  from standings;

comment on view public_standings is
  'Standings for signed-out visitors: usernames only. No full_name, no player_id.';

-- -----------------------------------------------------------------------------
-- The pot, from the one function that calculates it.
--
-- Made SECURITY DEFINER rather than copied into a view. The pot being computed
-- in exactly one place is the whole point of league_pot() — the World Cup build
-- had the figure written down twice and the two disagreed, which is how players
-- were shown a prize that did not match what the payout actually paid. A second
-- copy here for guests would reintroduce precisely that.
--
-- Safe to run as owner: it takes a league id and returns four aggregate counts.
-- There is no row-level data in the result, and leagues are public anyway.
-- -----------------------------------------------------------------------------
create or replace function league_pot(p_league_id bigint)
returns table (
  entry_fee integer,
  paid      integer,
  entered   integer,
  pot       integer
)
language sql
stable
security definer
set search_path = public
as $$
  select l.entry_fee,
         count(*) filter (where le.paid)::integer,
         count(le.player_id)::integer,
         (l.entry_fee * count(*) filter (where le.paid))::integer
    from leagues l
    left join league_entries le on le.league_id = l.id
    left join players p on p.id = le.player_id and p.pending_delete_at is null
   where l.id = p_league_id
     and (le.player_id is null or p.id is not null)
   group by l.entry_fee;
$$;

-- -----------------------------------------------------------------------------
-- The upset card.
--
-- security_invoker is dropped so a signed-out visitor can read it. That option
-- was defence in depth, not the actual protection: the view only ever returns
-- matches with status = 'finished', and a finished match is long past its lock,
-- at which point every pick on it is already public to the league. Suite 25
-- §86b is the test that holds that line — a match still being played is not an
-- upset — and it is what makes this safe rather than the invoker setting.
--
-- What a guest gains is the usernames of the people who called a result that
-- has already happened. That is the part worth showing.
-- -----------------------------------------------------------------------------
alter view gameweek_upsets set (security_invoker = false);

-- -----------------------------------------------------------------------------
-- The grants. Narrow on purpose: four read-only objects and one aggregate.
-- -----------------------------------------------------------------------------
grant select on public_leagues, public_standings, gameweek_upsets to anon;
grant execute on function league_pot(bigint) to anon;


-- ## 0032_chip_needs_prediction.sql

-- =============================================================================
-- Migration 0032 — a chip is worthless without a prediction under it
--
-- A joker doubles the points on a match. recalculate_scores() builds from
-- `predictions join matches`, with chips joined on afterwards — so a chip on a
-- match the player never predicted produces no row at all. It scores nothing,
-- and because of the unique constraint on (league_id, player_id, gameweek,
-- kind) it is spent for the gameweek. The player is charged their one joker and
-- gets nothing back, with no error and nothing on screen to say so.
--
-- Nothing prevented it. The chips_write_own policy checks ownership, payment
-- and the lock, and those are all authorisation questions; whether a prediction
-- exists is an invariant of the data, which is why it belongs in a trigger
-- rather than in a policy. A CHECK constraint cannot express it — it needs a
-- subquery against another table.
--
-- The hole in the UI was narrower and nastier than a missing check. Score
-- entry is debounced, and handleChip tested only `home_score`, so typing a
-- single digit into the home box and tapping the joker passed the guard while
-- flush() quietly refused to save an incomplete prediction. Fixed in the page
-- too, but the page is not where this should be decided.
-- =============================================================================

create or replace function chip_requires_prediction()
returns trigger
language plpgsql
as $$
begin
  if not exists (
    select 1 from predictions p
     where p.match_id  = new.match_id
       and p.player_id = new.player_id
  ) then
    raise exception
      'Enter your score prediction for this match before placing a %.', new.kind
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists chips_require_prediction on chips;
create trigger chips_require_prediction
  before insert or update of match_id, player_id on chips
  for each row execute function chip_requires_prediction();

comment on function chip_requires_prediction() is
  'A chip must sit on a match its owner has predicted, or it scores nothing and is still consumed for the gameweek.';

-- -----------------------------------------------------------------------------
-- The other direction.
--
-- The invariant can also be broken by removing the prediction from under an
-- existing chip. There is no such path in the app today — savePrediction only
-- upserts, and clear_moved_match already clears chips alongside predictions
-- when a fixture changes gameweek — but "there is no path today" is not a
-- constraint. A real foreign key cannot express this either, because chips
-- reference (match_id, league_id, gameweek) and predictions are keyed on
-- (match_id, player_id).
--
-- Deleting rather than refusing: a prediction being withdrawn is legitimate,
-- and the chip that depended on it should follow it out rather than block it.
-- -----------------------------------------------------------------------------
create or replace function prediction_delete_drops_chip()
returns trigger
language plpgsql
as $$
begin
  delete from chips c
   where c.match_id  = old.match_id
     and c.player_id = old.player_id;
  return old;
end;
$$;

drop trigger if exists predictions_drop_chip on predictions;
create trigger predictions_drop_chip
  before delete on predictions
  for each row execute function prediction_delete_drops_chip();

comment on function prediction_delete_drops_chip() is
  'Withdrawing a prediction takes any chip on that match with it, so a chip is never left stranded on a match with no pick.';

-- -----------------------------------------------------------------------------
-- Anything already in that state loses the chip, because the chip was never
-- going to score. Better the player sees it gone and can re-place it than
-- discovers on Monday that their joker did nothing.
-- -----------------------------------------------------------------------------
delete from chips c
 where not exists (
   select 1 from predictions p
    where p.match_id = c.match_id and p.player_id = c.player_id
 );

-- -----------------------------------------------------------------------------
-- clear_moved_match(): chips before predictions.
--
-- A consequence of the trigger above, and worth spelling out. The function
-- deleted predictions first and then chips, counting each. Now that removing a
-- prediction takes its chip with it, the chips were already gone by the time
-- the second delete ran, so it counted zero — and that count is not just
-- cosmetic: it is the `chips_dropped` figure in the Telegram alert that tells
-- players a moved fixture cost them a chip. It would have quietly started
-- saying nobody lost one.
--
-- Deleting chips first makes the accounting honest again and leaves the trigger
-- with nothing to do. Same rows removed either way; only the order changes.
-- -----------------------------------------------------------------------------
create or replace function clear_moved_match(p_match_id bigint, p_from_gw integer)
returns jsonb
language plpgsql
as $$
declare v_preds int := 0; v_chips int := 0; v_played boolean;
begin
  select status = 'finished' or kickoff <= now()
    into v_played from matches where id = p_match_id;

  -- A played match keeps its picks. Its result is already on the leaderboard.
  if coalesce(v_played, false) then
    update matches set moved_at = now(), moved_from = p_from_gw where id = p_match_id;
    return jsonb_build_object('predictions_cleared', 0, 'chips_cleared', 0, 'kept', true);
  end if;

  -- Chips FIRST — see the note above.
  delete from chips where match_id = p_match_id;
  get diagnostics v_chips = row_count;
  delete from predictions where match_id = p_match_id;
  get diagnostics v_preds = row_count;

  update matches set moved_at = now(), moved_from = p_from_gw where id = p_match_id;

  return jsonb_build_object(
    'predictions_cleared', v_preds, 'chips_cleared', v_chips, 'kept', false);
end;
$$;


-- ## 0033_paid_is_per_league.sql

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


-- ## 0034_live_board_is_paid_only.sql

-- =============================================================================
-- Migration 0034 — a live leaderboard shows the people who can actually win
--
-- Until now `standings` listed everyone who had joined, paid or not. On a
-- league in progress that is misleading in a specific, expensive way:
-- league_payouts() ranks PAID entries only, so the rank a player read off the
-- leaderboard was not the rank that would decide their money. Six players at
-- zero, one of them paid, all shown as joint first.
--
-- The rule is now: a league still running shows paid entries; a league that is
-- over shows everybody. Finished tables are history and should not be rewritten
-- — Early Doors had 31 entries and 27 payers, and that is what happened.
--
-- Doing it inside the view rather than in the page matters for two reasons.
-- The window functions run after the filter, so `rank` and `ordering` are
-- computed across the paid field and now agree with league_payouts(). And
-- public_standings selects from this view, so the guest leaderboard inherits
-- the same rule without ever being handed a `paid` column — payment state
-- stays off the public internet, which was the point of 0031.
--
-- Consequence worth stating: an unpaid player disappears from the live board
-- until the admin marks them paid. The dashboard already tells them why —
-- "UNPAID · Pay up to be eligible for prizes" — so the explanation exists on
-- the screen they land on first.
-- =============================================================================

drop view if exists standings cascade;

create view standings as
select
  le.league_id, le.player_id, pl.username, pl.full_name,
  pl.club, c.crest as club_crest,
  coalesce(sum(pr.points), 0)::integer                          as points,
  count(pr.id) filter (where pr.points in (5,10))::integer      as exact_scores,
  count(pr.id) filter (where pr.points in (3,5,6,10))::integer  as correct_outcomes,
  coalesce(sum(pr.points) filter (where c2.kind = 'joker'), 0)::integer as joker_points,
  count(pr.id) filter (where pr.points = 2)::integer            as wildcard_saves,
  count(pr.id)::integer                                         as picks_made,
  rank() over (
    partition by le.league_id
    order by coalesce(sum(pr.points), 0)                                  desc,
             count(pr.id) filter (where pr.points in (5,10))              desc,
             count(pr.id) filter (where pr.points in (3,5,6,10))          desc,
             coalesce(sum(pr.points) filter (where c2.kind = 'joker'), 0) desc
  )::integer                                                    as rank,
  row_number() over (
    partition by le.league_id
    order by coalesce(sum(pr.points), 0)                                  desc,
             count(pr.id) filter (where pr.points in (5,10))              desc,
             count(pr.id) filter (where pr.points in (3,5,6,10))          desc,
             coalesce(sum(pr.points) filter (where c2.kind = 'joker'), 0) desc,
             pl.username                                                  asc
  )::integer                                                    as ordering
from league_entries le
join players pl on pl.id = le.player_id
join leagues  l  on l.id = le.league_id
left join clubs c on c.name = pl.club
left join matches m      on m.league_id = le.league_id
left join predictions pr on pr.match_id = m.id and pr.player_id = le.player_id
left join chips c2       on c2.match_id  = pr.match_id
                        and c2.player_id = pr.player_id
                        and c2.kind      = 'joker'
where pl.pending_delete_at is null
  -- The whole change. A finished league keeps everyone; a live one lists only
  -- the entries that can win something.
  and (le.paid or l.status = 'complete')
group by le.league_id, le.player_id, pl.username, pl.full_name, pl.club, c.crest;

comment on view standings is
  'League standings. While a league is running this is PAID entries only, so rank matches league_payouts(); once it is complete every entry appears, because a finished table is a record of what happened.';

grant select on standings to authenticated;

-- `drop ... cascade` took these with it. Recreated exactly as they were.
create or replace view public_standings as
select league_id, username, club, club_crest,
       points, exact_scores, correct_outcomes, joker_points, wildcard_saves,
       picks_made, rank, ordering
  from standings;

comment on view public_standings is
  'Standings for signed-out visitors: usernames only. No full_name, no player_id.';

grant select on public_standings to anon;

-- `drop ... cascade` also takes player_history, which the profile page reads.
-- Recreated verbatim from 0020. It filters on status = 'complete', so it was
-- always a record of finished leagues and the new rule does not narrow it.
create or replace view player_history
with (security_invoker = true) as
select s.player_id, s.username,
       l.id as league_id, l.slug, l.name as league_name, l.sequence,
       s.points, s.rank, s.exact_scores, s.correct_outcomes, l.ends_at
  from standings s
  join leagues l on l.id = s.league_id
 where l.status = 'complete';

grant select on player_history to authenticated;
-- =============================================================================
-- Migration 0035 — the prize split belongs to the league
--
-- League 2 pays the top five: 40 / 20 / 15 / 10 / 5, admin 10. League 1 paid
-- the top three: 50 / 25 / 15, admin 10.
--
-- prize_split was one row for the whole competition, and league_payouts()
-- recomputes from it every time it is asked. So editing that row for league 2
-- would also have rewritten league 1's final payouts: AD21's ₹6,750 would have
-- shown as ₹5,400 on a league that has already been paid. A split is a promise
-- made to the people who paid into that league, so it lives on that league.
--
--   leagues.admin_pc   the admin's cut, % of the total pot
--   leagues.prize_pc   the prizes in finishing order: {40,20,15,10,5}
--
-- One CHECK keeps each row whole: admin plus prizes total exactly 100, every
-- prize is positive, and no place is paid more than the place above it. It is
-- wrapped in coalesce because a CHECK that evaluates to NULL passes (see 0021).
--
-- A trigger freezes the split once the league's first match locks. By then
-- people have paid in on the terms they were shown, and a completed league's
-- payouts must never move.
--
-- prize_split itself is NOT dropped here. The app that is live when this runs
-- still reads it, so dropping it would break the rules page and the leaderboard
-- until the new build deploys. Nothing in the database reads it after this
-- migration. 0036 drops it once the new build is live.
-- =============================================================================

create or replace function prize_split_is_valid(p_admin integer, p_prizes integer[])
returns boolean
language sql
immutable
as $$
  select coalesce(
       p_admin between 0 and 100
   and array_ndims(p_prizes) = 1
   and cardinality(p_prizes) between 1 and 20
   and array_position(p_prizes, null) is null
   and p_admin + (select sum(x) from unnest(p_prizes) x) = 100
   and not exists (select 1 from unnest(p_prizes) x where x <= 0)
   and not exists (
         select 1
           from unnest(p_prizes) with ordinality a(x, i)
           join unnest(p_prizes) with ordinality b(y, j) on j = i + 1
          where y > x),
   false);
$$;

comment on function prize_split_is_valid(integer, integer[]) is
  'True when admin + prizes total 100, every prize is positive, and no place is paid more than the place above it. NULL input is invalid, not passed.';

alter table leagues
  add column admin_pc integer,
  add column prize_pc integer[];

-- Every league starts on the split that was in force, league 1 included.
update leagues l
   set admin_pc = ps.admin_pc,
       prize_pc = array[ps.first_pc, ps.second_pc, ps.third_pc]
  from prize_split ps
 where ps.id;

-- League 2 pays the top five.
update leagues
   set admin_pc = 10,
       prize_pc = array[40, 20, 15, 10, 5]
 where sequence = 2;

alter table leagues
  alter column admin_pc set not null,
  alter column prize_pc set not null,
  add constraint leagues_prize_split_valid check (prize_split_is_valid(admin_pc, prize_pc));

comment on column leagues.admin_pc is
  'The admin''s cut, % of the TOTAL pot. admin_pc + sum(prize_pc) = 100.';
comment on column leagues.prize_pc is
  'Prize % of the TOTAL pot, in finishing order. {40,20,15,10,5} pays five places. Frozen once the league''s first match locks.';

-- -----------------------------------------------------------------------------
-- The freeze.
-- -----------------------------------------------------------------------------
create or replace function freeze_prize_split()
returns trigger
language plpgsql
as $$
begin
  if (new.admin_pc is distinct from old.admin_pc
      or new.prize_pc is distinct from old.prize_pc)
     and (old.status = 'complete'
          or exists (select 1 from matches m
                      where m.league_id = old.id
                        and m.status <> 'postponed'
                        and m.lock_at <= now()))
  then
    raise exception 'The prize split for % is frozen: its first match has locked, and people paid in on the split they were shown.', old.name
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists leagues_freeze_prize_split on leagues;
create trigger leagues_freeze_prize_split
  before update of admin_pc, prize_pc on leagues
  for each row execute function freeze_prize_split();

-- -----------------------------------------------------------------------------
-- league_payouts(): identical to 0003 except where the percentages come from.
-- Tied ranks still pool the positions they occupy, and that logic never assumed
-- three places, so a tie for 5th takes half of 5th and a tie for 4th pools
-- 4th and 5th.
-- -----------------------------------------------------------------------------
create or replace function league_payouts(p_league_id bigint)
returns table (
  player_id uuid,
  username  text,
  rank      integer,
  points    integer,
  share_pc  numeric,
  payout    integer
)
language sql
stable
as $$
  with prize_positions as (
    select p.pos::integer as pos, p.pc
      from leagues l,
           unnest(l.prize_pc) with ordinality as p(pc, pos)
     where l.id = p_league_id
  ),
  pot as (
    select l.entry_fee * (
             select count(*) from league_entries le
              where le.league_id = l.id and le.paid
           ) as total
      from leagues l
     where l.id = p_league_id
  ),
  -- Rank among PAID entries only, using the agreed tiebreak.
  paid_standings as (
    select s.player_id, s.username, s.points,
           rank() over (
             order by s.points desc, s.exact_scores desc,
                      s.correct_outcomes desc, s.joker_points desc
           )::integer as rank
      from standings s
      join league_entries le
        on le.league_id = s.league_id and le.player_id = s.player_id and le.paid
     where s.league_id = p_league_id
  ),
  groups as (
    select rank, count(*)::integer as n from paid_standings group by rank
  ),
  group_share as (
    select g.rank, g.n,
           coalesce((
             select sum(pp.pc) from prize_positions pp
              where pp.pos between g.rank and g.rank + g.n - 1
           ), 0)::numeric as pool_pc
      from groups g
  ),
  paid_out as (
    select psd.player_id, psd.username, psd.rank, psd.points,
           round(gs.pool_pc / gs.n, 4)                                as share_pc,
           floor((select total from pot) * gs.pool_pc / gs.n / 100)::integer as payout
      from paid_standings psd
      join group_share gs on gs.rank = psd.rank
  )
  select * from paid_out
  union all
  -- The admin cut plus whatever rounding left behind.
  select null::uuid, '(admin + rounding)', null::integer, null::integer,
         null::numeric,
         ((select total from pot) - coalesce((select sum(payout) from paid_out), 0))::integer
  order by rank nulls last, username;
$$;

comment on function league_payouts(bigint) is
  'Final rupee payouts for a league, from that league''s own prize_pc. Tied ranks pool their prize positions and split equally. Paid entries only. Floors to whole rupees; the remainder appears on the (admin + rounding) row.';

revoke execute on function league_payouts(bigint) from anon;

-- -----------------------------------------------------------------------------
-- claim_announcements(): verbatim from 0024 except prize_money, which now uses
-- the paying league's own admin cut.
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
  v_schedule jsonb;
  v_total    int;
begin
  with claimed as (
    update players set announced_at = now()
     where announced_at is null and pending_delete_at is null
    returning username, full_name, created_at
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'username', username, 'full_name', full_name, 'joined_at', created_at
         ) order by created_at), '[]'::jsonb)
    into v_signups from claimed;

  select count(*) into v_total from players where pending_delete_at is null;

  with claimed as (
    update league_entries le set paid_announced_at = now()
     where le.paid and le.paid_announced_at is null
       and exists (select 1 from players p
                    where p.id = le.player_id and p.pending_delete_at is null)
    returning le.player_id, le.league_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'username', p.username, 'full_name', p.full_name, 'league', l.name,
           'paid_count', cnt.paid_count,
           'pot', l.entry_fee * cnt.paid_count,
           'prize_money', floor(l.entry_fee * cnt.paid_count
                                * (100 - l.admin_pc) / 100.0)
         ) order by p.username), '[]'::jsonb)
    into v_payments
    from claimed c
    join players p on p.id = c.player_id
    join leagues l on l.id = c.league_id
    cross join lateral (
      select count(*) as paid_count from league_entries le2
       where le2.league_id = c.league_id and le2.paid
    ) cnt;

  with claimed as (
    update match_changes set announced_at = now()
     where announced_at is null
    returning match_id, old_kickoff, new_kickoff, old_gameweek, new_gameweek
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'match',        m.home || ' v ' || m.away,
           'old_kickoff',  c.old_kickoff,
           'new_kickoff',  c.new_kickoff,
           'old_gameweek', c.old_gameweek,
           'new_gameweek', c.new_gameweek,
           'league',       l.name,
           'gameweek_changed', c.old_gameweek is distinct from c.new_gameweek,
           -- Out of step with the rest of its gameweek? Null when it is the
           -- only match in there, because there is nothing to be out of step
           -- with and "unknown" must not read as "fine".
           'outlier',      case
                             when gw.first_k is null then null
                             else c.new_kickoff < gw.first_k - interval '3 days'
                               or c.new_kickoff > gw.last_k  + interval '3 days'
                           end
         ) order by c.new_kickoff), '[]'::jsonb)
    into v_schedule
    from claimed c
    join matches m on m.id = c.match_id
    join leagues l on l.id = m.league_id
    cross join lateral (
      select min(o.kickoff) as first_k, max(o.kickoff) as last_k
        from matches o
       where o.league_id = m.league_id
         and o.gameweek  = m.gameweek
         and o.id <> m.id
    ) gw;

  return jsonb_build_object(
    'signups', v_signups, 'payments', v_payments, 'schedule', v_schedule,
    'total_players', v_total
  );
end;
$$;

revoke execute on function claim_announcements() from authenticated, anon, public;

-- -----------------------------------------------------------------------------
-- Guests see the split too. The rules page and the pot card are public, and
-- the split is the most public fact about the competition. Columns appended
-- at the end, which is all create-or-replace allows.
-- -----------------------------------------------------------------------------
create or replace view public_leagues as
select id, slug, name, sequence, first_gw, last_gw, status, starts_at, ends_at, entry_fee,
       admin_pc, prize_pc
  from leagues;
-- =============================================================================
-- Migration 0036 — drop prize_split
--
-- Run ONLY after the build that reads leagues.prize_pc is live on Vercel.
-- Before that, the deployed app still reads prize_split, and the rules page and
-- the leaderboard pot card depend on it.
--
-- Since 0035 nothing in the database reads this table. Leaving it would keep a
-- second copy of the money that anyone could edit and believe had done
-- something. Rule 7: one source for the money.
-- =============================================================================

drop table if exists prize_split;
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
