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
