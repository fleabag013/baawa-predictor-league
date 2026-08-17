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
