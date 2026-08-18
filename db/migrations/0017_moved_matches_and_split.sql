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
