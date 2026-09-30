-- =============================================================================
-- Migration 0035 — the prize split belongs to the league
--
-- League 2 pays the top five: 40 / 20 / 15 / 10 / 5, admin 10. League 1 paid
-- the top three: 50 / 25 / 15, admin 10.
--
-- prize_split was one row for the whole competition, and league_payouts()
-- recomputes from it every time it is asked. So editing that row for league 2
-- would also have rewritten league 1's final payouts: AD21's ₹6,750 would have
-- shown as ₹5,400 on a league that has already been paid. A split is a promise
-- made to the people who paid into that league, so it lives on that league.
--
--   leagues.admin_pc   the admin's cut, % of the total pot
--   leagues.prize_pc   the prizes in finishing order: {40,20,15,10,5}
--
-- One CHECK keeps each row whole: admin plus prizes total exactly 100, every
-- prize is positive, and no place is paid more than the place above it. It is
-- wrapped in coalesce because a CHECK that evaluates to NULL passes (see 0021).
--
-- A trigger freezes the split once the league's first match locks. By then
-- people have paid in on the terms they were shown, and a completed league's
-- payouts must never move.
--
-- prize_split itself is NOT dropped here. The app that is live when this runs
-- still reads it, so dropping it would break the rules page and the leaderboard
-- until the new build deploys. Nothing in the database reads it after this
-- migration. 0036 drops it once the new build is live.
-- =============================================================================

create or replace function prize_split_is_valid(p_admin integer, p_prizes integer[])
returns boolean
language sql
immutable
as $$
  select coalesce(
       p_admin between 0 and 100
   and array_ndims(p_prizes) = 1
   and cardinality(p_prizes) between 1 and 20
   and array_position(p_prizes, null) is null
   and p_admin + (select sum(x) from unnest(p_prizes) x) = 100
   and not exists (select 1 from unnest(p_prizes) x where x <= 0)
   and not exists (
         select 1
           from unnest(p_prizes) with ordinality a(x, i)
           join unnest(p_prizes) with ordinality b(y, j) on j = i + 1
          where y > x),
   false);
$$;

comment on function prize_split_is_valid(integer, integer[]) is
  'True when admin + prizes total 100, every prize is positive, and no place is paid more than the place above it. NULL input is invalid, not passed.';

alter table leagues
  add column admin_pc integer,
  add column prize_pc integer[];

-- Every league starts on the split that was in force, league 1 included.
update leagues l
   set admin_pc = ps.admin_pc,
       prize_pc = array[ps.first_pc, ps.second_pc, ps.third_pc]
  from prize_split ps
 where ps.id;

-- League 2 pays the top five.
update leagues
   set admin_pc = 10,
       prize_pc = array[40, 20, 15, 10, 5]
 where sequence = 2;

alter table leagues
  alter column admin_pc set not null,
  alter column prize_pc set not null,
  add constraint leagues_prize_split_valid check (prize_split_is_valid(admin_pc, prize_pc));

comment on column leagues.admin_pc is
  'The admin''s cut, % of the TOTAL pot. admin_pc + sum(prize_pc) = 100.';
comment on column leagues.prize_pc is
  'Prize % of the TOTAL pot, in finishing order. {40,20,15,10,5} pays five places. Frozen once the league''s first match locks.';

-- -----------------------------------------------------------------------------
-- The freeze.
-- -----------------------------------------------------------------------------
create or replace function freeze_prize_split()
returns trigger
language plpgsql
as $$
begin
  if (new.admin_pc is distinct from old.admin_pc
      or new.prize_pc is distinct from old.prize_pc)
     and (old.status = 'complete'
          or exists (select 1 from matches m
                      where m.league_id = old.id
                        and m.status <> 'postponed'
                        and m.lock_at <= now()))
  then
    raise exception 'The prize split for % is frozen: its first match has locked, and people paid in on the split they were shown.', old.name
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists leagues_freeze_prize_split on leagues;
create trigger leagues_freeze_prize_split
  before update of admin_pc, prize_pc on leagues
  for each row execute function freeze_prize_split();

-- -----------------------------------------------------------------------------
-- league_payouts(): identical to 0003 except where the percentages come from.
-- Tied ranks still pool the positions they occupy, and that logic never assumed
-- three places, so a tie for 5th takes half of 5th and a tie for 4th pools
-- 4th and 5th.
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
  with prize_positions as (
    select p.pos::integer as pos, p.pc
      from leagues l,
           unnest(l.prize_pc) with ordinality as p(pc, pos)
     where l.id = p_league_id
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
  'Final rupee payouts for a league, from that league''s own prize_pc. Tied ranks pool their prize positions and split equally. Paid entries only. Floors to whole rupees; the remainder appears on the (admin + rounding) row.';

revoke execute on function league_payouts(bigint) from anon;

-- -----------------------------------------------------------------------------
-- claim_announcements(): verbatim from 0024 except prize_money, which now uses
-- the paying league's own admin cut.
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
                                * (100 - l.admin_pc) / 100.0)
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
-- Guests see the split too. The rules page and the pot card are public, and
-- the split is the most public fact about the competition. Columns appended
-- at the end, which is all create-or-replace allows.
-- -----------------------------------------------------------------------------
create or replace view public_leagues as
select id, slug, name, sequence, first_gw, last_gw, status, starts_at, ends_at, entry_fee,
       admin_pc, prize_pc
  from leagues;
