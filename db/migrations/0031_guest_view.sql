-- =============================================================================
-- Migration 0031 — a read-only guest view of the league
--
-- So the league can be shown to someone without an account: the standings, the
-- pot, the upset of the gameweek and the real Premier League table, and
-- nothing else.
--
-- What a guest deliberately CANNOT see, and why:
--
--   players.full_name     — the group signed up to a WhatsApp league, not to
--                           having their legal names on the public internet.
--                           Usernames are handles they chose; names are not.
--   league_entries.paid   — who owes money is between them and the admin. The
--                           aggregate ("27 paid") is fine; the row is not.
--   sidelines             — a private channel between friends.
--   predictions           — except where a finished match already made them
--                           public, which is what the upset card shows.
--   settings              — holds the admin's UPI id.
--   players               — the table itself stays unreachable.
--
-- Every guest-facing object below is a plain view owned by the migration
-- runner, NOT security_invoker. That is the mechanism: permission on the
-- underlying tables is checked as the view's owner, so anon never needs — and
-- never gets — a grant on players, leagues or standings themselves. The view
-- is the entire surface, and it exposes exactly the columns listed here.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- The league itself. Entry fee included: it is quoted on the rules page, which
-- has been public since the beginning.
-- -----------------------------------------------------------------------------
create or replace view public_leagues as
select id, slug, name, sequence, first_gw, last_gw, status, starts_at, ends_at, entry_fee
  from leagues;

comment on view public_leagues is
  'Leagues, for signed-out visitors. Same columns the app already shows a player.';

-- -----------------------------------------------------------------------------
-- The standings, minus the two columns a stranger has no business seeing.
--
-- player_id goes too. It is not secret, but handing out the id of every player
-- is handing out the deep link to their profile, and profiles are not public.
-- -----------------------------------------------------------------------------
create or replace view public_standings as
select league_id, username, club, club_crest,
       points, exact_scores, correct_outcomes, joker_points, wildcard_saves,
       picks_made, rank, ordering
  from standings;

comment on view public_standings is
  'Standings for signed-out visitors: usernames only. No full_name, no player_id.';

-- -----------------------------------------------------------------------------
-- The pot, from the one function that calculates it.
--
-- Made SECURITY DEFINER rather than copied into a view. The pot being computed
-- in exactly one place is the whole point of league_pot() — the World Cup build
-- had the figure written down twice and the two disagreed, which is how players
-- were shown a prize that did not match what the payout actually paid. A second
-- copy here for guests would reintroduce precisely that.
--
-- Safe to run as owner: it takes a league id and returns four aggregate counts.
-- There is no row-level data in the result, and leagues are public anyway.
-- -----------------------------------------------------------------------------
create or replace function league_pot(p_league_id bigint)
returns table (
  entry_fee integer,
  paid      integer,
  entered   integer,
  pot       integer
)
language sql
stable
security definer
set search_path = public
as $$
  select l.entry_fee,
         count(*) filter (where le.paid)::integer,
         count(le.player_id)::integer,
         (l.entry_fee * count(*) filter (where le.paid))::integer
    from leagues l
    left join league_entries le on le.league_id = l.id
    left join players p on p.id = le.player_id and p.pending_delete_at is null
   where l.id = p_league_id
     and (le.player_id is null or p.id is not null)
   group by l.entry_fee;
$$;

-- -----------------------------------------------------------------------------
-- The upset card.
--
-- security_invoker is dropped so a signed-out visitor can read it. That option
-- was defence in depth, not the actual protection: the view only ever returns
-- matches with status = 'finished', and a finished match is long past its lock,
-- at which point every pick on it is already public to the league. Suite 25
-- §86b is the test that holds that line — a match still being played is not an
-- upset — and it is what makes this safe rather than the invoker setting.
--
-- What a guest gains is the usernames of the people who called a result that
-- has already happened. That is the part worth showing.
-- -----------------------------------------------------------------------------
alter view gameweek_upsets set (security_invoker = false);

-- -----------------------------------------------------------------------------
-- The grants. Narrow on purpose: four read-only objects and one aggregate.
-- -----------------------------------------------------------------------------
grant select on public_leagues, public_standings, gameweek_upsets to anon;
grant execute on function league_pot(bigint) to anon;
