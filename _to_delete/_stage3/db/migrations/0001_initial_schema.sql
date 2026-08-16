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
