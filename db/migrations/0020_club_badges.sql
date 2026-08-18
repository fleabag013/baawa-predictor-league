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
