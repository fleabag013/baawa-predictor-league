-- =============================================================================
-- Migration 0003 — tied prizes split, and picks published to chat at lock
--
-- 1. league_payouts(league_id) turns final standings into rupee amounts, pooling
--    and splitting the prize percentages across any tied rank group.
-- 2. Picks are published to the sideline chat the moment a match locks. This
--    leaks nothing: RLS already makes every pick public at lock_at, so the chat
--    post is a convenience, not a new disclosure.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. PAYOUTS
--
-- Prize percentages are of the TOTAL pot: 1st 50, 2nd 25, 3rd 10, admin 15.
-- A tied rank group occupies consecutive prize positions, so it pools those
-- positions' percentages and splits them equally:
--
--   two tie for 1st   -> (50 + 25) / 2 = 37.5% each, next player is 3rd on 10%
--   three tie for 1st -> (50 + 25 + 10) / 3 = 28.33% each, nobody else is paid
--   two tie for 2nd   -> 1st 50%, then (25 + 10) / 2 = 17.5% each
--   two tie for 3rd   -> 1st 50%, 2nd 25%, then 10 / 2 = 5% each
--
-- Only PAID entries count, both for the size of the pot and for who can be paid
-- from it. Mark everyone paid before a league starts, so the money ranking and
-- the public leaderboard agree.
--
-- Payouts are floored to whole rupees. The undistributed remainder is returned
-- as its own row rather than silently vanishing — with a three-way split of an
-- odd pot it is a rupee or two, and it should be visible, not quietly kept.
-- -----------------------------------------------------------------------------

create or replace function league_payouts(p_league_id bigint)
returns table (
  player_id uuid,
  username  text,
  rank      integer,
  points    integer,
  share_pc  numeric,
  payout    integer
)
language sql
stable
as $$
  with ps as (
    select first_pc, second_pc, third_pc, admin_pc from prize_split where id
  ),
  prize_positions as (
    select 1 as pos, (select first_pc  from ps) as pc
    union all select 2, (select second_pc from ps)
    union all select 3, (select third_pc  from ps)
  ),
  pot as (
    select l.entry_fee * (
             select count(*) from league_entries le
              where le.league_id = l.id and le.paid
           ) as total
      from leagues l
     where l.id = p_league_id
  ),
  -- Rank among PAID entries only, using the agreed tiebreak.
  paid_standings as (
    select s.player_id, s.username, s.points,
           rank() over (
             order by s.points desc, s.exact_scores desc,
                      s.correct_outcomes desc, s.joker_points desc
           )::integer as rank
      from standings s
      join league_entries le
        on le.league_id = s.league_id and le.player_id = s.player_id and le.paid
     where s.league_id = p_league_id
  ),
  groups as (
    select rank, count(*)::integer as n from paid_standings group by rank
  ),
  group_share as (
    select g.rank, g.n,
           coalesce((
             select sum(pp.pc) from prize_positions pp
              where pp.pos between g.rank and g.rank + g.n - 1
           ), 0)::numeric as pool_pc
      from groups g
  ),
  paid_out as (
    select psd.player_id, psd.username, psd.rank, psd.points,
           round(gs.pool_pc / gs.n, 4)                                as share_pc,
           floor((select total from pot) * gs.pool_pc / gs.n / 100)::integer as payout
      from paid_standings psd
      join group_share gs on gs.rank = psd.rank
  )
  select * from paid_out
  union all
  -- The admin cut plus whatever rounding left behind.
  select null::uuid, '(admin + rounding)', null::integer, null::integer,
         null::numeric,
         ((select total from pot) - coalesce((select sum(payout) from paid_out), 0))::integer
  order by rank nulls last, username;
$$;

comment on function league_payouts(bigint) is
  'Final rupee payouts for a league. Tied ranks pool their prize positions and split equally. Paid entries only. Floors to whole rupees; the remainder appears on the (admin + rounding) row.';

revoke execute on function league_payouts(bigint) from anon;

-- -----------------------------------------------------------------------------
-- 2. PUBLISHING PICKS TO CHAT AT LOCK
--
-- matches.chat_posted (from 0001) tracked the fixture announcement. Picks are a
-- separate post at a separate moment, so it gets its own timestamp rather than
-- being overloaded onto the same flag — the World Cup build's habit of reusing
-- one field for two meanings is what made its joker slots so hard to reason
-- about.
-- -----------------------------------------------------------------------------

alter table matches
  add column picks_published_at timestamptz;

comment on column matches.picks_published_at is
  'When this match''s picks were posted to the sideline chat. NULL = not yet posted. Set by the chat job, never by a player.';

-- What the chat job asks for: matches that have locked but whose picks have not
-- been posted yet. Postponed matches are excluded — their picks are moot.
create view chat_pending_picks
with (security_invoker = true) as
select m.id as match_id, m.league_id, m.gameweek,
       m.home, m.away, m.kickoff, m.lock_at,
       count(p.id)::integer as pick_count
  from matches m
  left join predictions p on p.match_id = m.id
 where m.lock_at <= now()
   and m.picks_published_at is null
   and m.status <> 'postponed'
 group by m.id, m.league_id, m.gameweek, m.home, m.away, m.kickoff, m.lock_at;

-- Every pick on a locked match, ready to format into a message. The lock_at
-- guard plus security_invoker means this can never reveal an unlocked pick,
-- even if it is queried by a player's own session.
create view match_picks
with (security_invoker = true) as
select m.id as match_id, m.league_id, m.gameweek,
       m.home, m.away, m.kickoff,
       pl.username,
       p.home_score, p.away_score,
       c.kind as chip,
       p.points
  from matches m
  join predictions p on p.match_id = m.id
  join players pl     on pl.id = p.player_id
  left join chips c   on c.match_id = m.id and c.player_id = p.player_id
 where m.lock_at <= now();

grant select on chat_pending_picks, match_picks to authenticated;

-- Players must never be able to mark something as published.
revoke all on matches from authenticated;
grant select on matches to authenticated;
