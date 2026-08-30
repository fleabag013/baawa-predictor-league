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
