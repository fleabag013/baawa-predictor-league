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
