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
