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
