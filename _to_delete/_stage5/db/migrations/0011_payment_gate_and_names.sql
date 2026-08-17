-- =============================================================================
-- Migration 0011 — payment gate, and full names on the leaderboard
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Full name on the standings view, for the small line under each username.
-- -----------------------------------------------------------------------------

drop view if exists standings cascade;

create view standings as
select
  le.league_id,
  le.player_id,
  pl.username,
  pl.full_name,
  coalesce(sum(pr.points), 0)::integer                          as points,
  count(pr.id) filter (where pr.points in (5,10))::integer      as exact_scores,
  count(pr.id) filter (where pr.points in (3,5,6,10))::integer  as correct_outcomes,
  coalesce(sum(pr.points) filter (where c.kind = 'joker'), 0)::integer as joker_points,
  count(pr.id) filter (where pr.points = 2)::integer            as wildcard_saves,
  count(pr.id)::integer                                         as picks_made,
  rank() over (
    partition by le.league_id
    order by coalesce(sum(pr.points), 0)                                 desc,
             count(pr.id) filter (where pr.points in (5,10))             desc,
             count(pr.id) filter (where pr.points in (3,5,6,10))         desc,
             coalesce(sum(pr.points) filter (where c.kind = 'joker'), 0) desc
  )::integer                                                    as rank,
  row_number() over (
    partition by le.league_id
    order by coalesce(sum(pr.points), 0)                                 desc,
             count(pr.id) filter (where pr.points in (5,10))             desc,
             count(pr.id) filter (where pr.points in (3,5,6,10))         desc,
             coalesce(sum(pr.points) filter (where c.kind = 'joker'), 0) desc,
             pl.username                                                 asc
  )::integer                                                    as ordering
from league_entries le
join players pl on pl.id = le.player_id
left join matches m      on m.league_id = le.league_id
left join predictions pr on pr.match_id = m.id and pr.player_id = le.player_id
left join chips c        on c.match_id  = pr.match_id
                        and c.player_id = pr.player_id
                        and c.kind      = 'joker'
group by le.league_id, le.player_id, pl.username, pl.full_name;

grant select on standings to authenticated;

-- `player_history` was dropped by the CASCADE above; rebuild it unchanged.
create view player_history
with (security_invoker = true) as
select s.player_id, s.username,
       l.id as league_id, l.slug, l.name as league_name, l.sequence,
       s.points, s.rank, s.exact_scores, s.correct_outcomes, l.ends_at
  from standings s
  join leagues l on l.id = s.league_id
 where l.status = 'complete';

grant select on player_history to authenticated;

-- -----------------------------------------------------------------------------
-- 2. THE PAYMENT GATE
--
-- Enforced here as well as in the UI. A gate that lives only in React is a
-- suggestion: anyone with devtools could still POST a prediction, and since only
-- paid entries compete for the pot, an unpaid player quietly accruing points
-- would be a genuine dispute rather than a cosmetic bug.
--
-- Note what is NOT gated: JOINING a league, and READING. You must be able to
-- enter and see the leaderboard and rules before you have paid — otherwise
-- there is nothing to pay for. What is gated is everything that affects the
-- competition: predictions, chips, and posting to the Sideline.
--
-- OPERATIONAL CONSEQUENCE, worth being clear about: a player cannot pick until
-- an admin ticks them as paid. If someone hands over cash on a Friday and is not
-- marked until Saturday, they have missed that gameweek. Mark people promptly.
-- -----------------------------------------------------------------------------

create or replace function has_paid_entry()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from league_entries le
     where le.player_id = auth.uid() and le.paid
  );
$$;

grant execute on function has_paid_entry() to authenticated;

-- Predictions: must be a PAID entrant of that league.
drop policy predictions_insert_own on predictions;
create policy predictions_insert_own on predictions
  for insert to authenticated
  with check (
    player_id = auth.uid()
    and exists (
      select 1
        from matches m
        join league_entries le
          on le.league_id = m.league_id and le.player_id = auth.uid()
       where m.id = match_id
         and m.lock_at > now()
         and le.paid
    )
  );

drop policy predictions_update_own on predictions;
create policy predictions_update_own on predictions
  for update to authenticated
  using (
    player_id = auth.uid()
    and exists (select 1 from matches m where m.id = match_id and m.lock_at > now())
  )
  with check (
    player_id = auth.uid()
    and exists (
      select 1
        from matches m
        join league_entries le
          on le.league_id = m.league_id and le.player_id = auth.uid()
       where m.id = match_id
         and m.lock_at > now()
         and le.paid
    )
  );

-- Chips: same rule on placing and moving. The USING clause is deliberately left
-- ungated so that someone whose payment is reversed can still REMOVE a chip they
-- already placed — being un-paid should not trap you with a chip you cannot lift.
drop policy chips_write_own on chips;
create policy chips_write_own on chips
  for all to authenticated
  using (
    player_id = auth.uid()
    and exists (select 1 from matches m where m.id = match_id and m.lock_at > now())
  )
  with check (
    player_id = auth.uid()
    and exists (
      select 1
        from matches m
        join league_entries le
          on le.league_id = m.league_id and le.player_id = auth.uid()
       where m.id = match_id
         and m.lock_at > now()
         and le.paid
    )
  );

-- The Sideline is part of the competition's social life, so it is behind the
-- gate too. Reading stays open.
drop policy sideline_insert_own on sideline_messages;
create policy sideline_insert_own on sideline_messages
  for insert to authenticated
  with check (
    author_id = auth.uid()
    and kind in ('chat','reaction')
    and has_paid_entry()
    and not exists (
      select 1 from sideline_messages sm
       where sm.author_id  = auth.uid()
         and sm.created_at > now() - interval '3 seconds'
    )
  );
