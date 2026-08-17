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
