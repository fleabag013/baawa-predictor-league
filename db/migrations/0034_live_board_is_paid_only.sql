-- =============================================================================
-- Migration 0034 — a live leaderboard shows the people who can actually win
--
-- Until now `standings` listed everyone who had joined, paid or not. On a
-- league in progress that is misleading in a specific, expensive way:
-- league_payouts() ranks PAID entries only, so the rank a player read off the
-- leaderboard was not the rank that would decide their money. Six players at
-- zero, one of them paid, all shown as joint first.
--
-- The rule is now: a league still running shows paid entries; a league that is
-- over shows everybody. Finished tables are history and should not be rewritten
-- — Early Doors had 31 entries and 27 payers, and that is what happened.
--
-- Doing it inside the view rather than in the page matters for two reasons.
-- The window functions run after the filter, so `rank` and `ordering` are
-- computed across the paid field and now agree with league_payouts(). And
-- public_standings selects from this view, so the guest leaderboard inherits
-- the same rule without ever being handed a `paid` column — payment state
-- stays off the public internet, which was the point of 0031.
--
-- Consequence worth stating: an unpaid player disappears from the live board
-- until the admin marks them paid. The dashboard already tells them why —
-- "UNPAID · Pay up to be eligible for prizes" — so the explanation exists on
-- the screen they land on first.
-- =============================================================================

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
join leagues  l  on l.id = le.league_id
left join clubs c on c.name = pl.club
left join matches m      on m.league_id = le.league_id
left join predictions pr on pr.match_id = m.id and pr.player_id = le.player_id
left join chips c2       on c2.match_id  = pr.match_id
                        and c2.player_id = pr.player_id
                        and c2.kind      = 'joker'
where pl.pending_delete_at is null
  -- The whole change. A finished league keeps everyone; a live one lists only
  -- the entries that can win something.
  and (le.paid or l.status = 'complete')
group by le.league_id, le.player_id, pl.username, pl.full_name, pl.club, c.crest;

comment on view standings is
  'League standings. While a league is running this is PAID entries only, so rank matches league_payouts(); once it is complete every entry appears, because a finished table is a record of what happened.';

grant select on standings to authenticated;

-- `drop ... cascade` took these with it. Recreated exactly as they were.
create or replace view public_standings as
select league_id, username, club, club_crest,
       points, exact_scores, correct_outcomes, joker_points, wildcard_saves,
       picks_made, rank, ordering
  from standings;

comment on view public_standings is
  'Standings for signed-out visitors: usernames only. No full_name, no player_id.';

grant select on public_standings to anon;

-- `drop ... cascade` also takes player_history, which the profile page reads.
-- Recreated verbatim from 0020. It filters on status = 'complete', so it was
-- always a record of finished leagues and the new rule does not narrow it.
create or replace view player_history
with (security_invoker = true) as
select s.player_id, s.username,
       l.id as league_id, l.slug, l.name as league_name, l.sequence,
       s.points, s.rank, s.exact_scores, s.correct_outcomes, l.ends_at
  from standings s
  join leagues l on l.id = s.league_id
 where l.status = 'complete';

grant select on player_history to authenticated;
