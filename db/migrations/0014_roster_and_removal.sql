-- =============================================================================
-- Migration 0014 — the admin roster, entry creation, and guarded removal
--
-- ── The deadlock this fixes ─────────────────────────────────────────────────
--
-- Signing up created a `players` row and nothing else. A `league_entries` row
-- was only ever created by the join button on the dashboard — which the payment
-- gate refuses to show an unpaid player. And the admin panel listed ENTRIES, so
-- a player with no entry was invisible and had no row to tick paid.
--
-- The result was a closed loop that no new player could escape:
--
--     sign up  ->  no entry  ->  gate sends them to /payment
--                            ->  admin cannot see them
--                            ->  nobody can mark them paid
--                            ->  gate sends them to /payment ...
--
-- Two changes break it. admin_roster() lists every PLAYER and left-joins their
-- entry, so a signup shows up the moment it exists. admin_set_paid() creates the
-- entry if it is missing instead of assuming one is already there.
--
-- ── On removal ──────────────────────────────────────────────────────────────
--
-- Deleting a player deletes their login, their picks and their chips, and there
-- is no undo in Postgres. So removal is two steps: mark, which hides them
-- everywhere and blocks their login but keeps every row, and purge, which is
-- final and refuses to run on anyone who was not marked first.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. The mark.
--
-- Not in any column GRANT to `authenticated`, so a player can neither mark
-- somebody else for deletion nor clear their own mark. Admin RPCs only.
-- -----------------------------------------------------------------------------

alter table players add column if not exists pending_delete_at timestamptz;

-- -----------------------------------------------------------------------------
-- 2. A marked player disappears from the public competition immediately.
--    That is what makes the undo window meaningful: they are gone from
--    everyone else's view, but nothing has actually been destroyed.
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
where pl.pending_delete_at is null
group by le.league_id, le.player_id, pl.username, pl.full_name;

grant select on standings to authenticated;

-- Dropped by the CASCADE above; rebuilt unchanged.
create view player_history
with (security_invoker = true) as
select s.player_id, s.username,
       l.id as league_id, l.slug, l.name as league_name, l.sequence,
       s.points, s.rank, s.exact_scores, s.correct_outcomes, l.ends_at
  from standings s
  join leagues l on l.id = s.league_id
 -- Only finished leagues. Dropping this clause makes an in-progress league show
 -- up as settled history, which suite 6 catches.
 where l.status = 'complete';

grant select on player_history to authenticated;

-- A marked player cannot sign in. Same NULL as an unknown username, so the
-- login form still reveals nothing about which accounts exist.
create or replace function login_email(p_username text)
returns text
language sql
stable
security definer
set search_path = public, auth
as $$
  select u.email
    from players p
    join auth.users u on u.id = p.id
   where lower(p.username) = lower(trim(p_username))
     and p.pending_delete_at is null;
$$;

grant execute on function login_email(text) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. The roster. Every player, whether or not they have an entry.
--
-- This is the fix for "I cannot see the players in the admin panel". The old
-- query started FROM league_entries, so it could only ever show people who had
-- already joined — which, behind the payment gate, was nobody.
-- -----------------------------------------------------------------------------

create or replace function admin_roster(p_league_id bigint)
returns table (
  player_id         uuid,
  username          text,
  full_name         text,
  is_admin          boolean,
  entry_id          bigint,
  joined            boolean,
  paid              boolean,
  joined_at         timestamptz,
  created_at        timestamptz,
  picks_made        integer,
  points            integer,
  pending_delete_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.id, p.username, p.full_name, p.is_admin,
    le.id, le.id is not null, coalesce(le.paid, false), le.joined_at, p.created_at,
    coalesce(st.picks_made, 0), coalesce(st.points, 0),
    p.pending_delete_at
  from players p
  left join league_entries le
    on le.player_id = p.id and le.league_id = p_league_id
  -- Counts come from the same view the public leaderboard uses, so the admin
  -- panel and the leaderboard can never disagree about somebody's total.
  left join standings st
    on st.player_id = p.id and st.league_id = p_league_id
  where is_admin()
  order by p.pending_delete_at nulls first, lower(p.username);
$$;

revoke execute on function admin_roster(bigint) from anon, public;
grant execute on function admin_roster(bigint) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Mark paid, creating the entry when there is not one.
--
-- The client used to UPDATE league_entries directly, which silently did nothing
-- when the row did not exist — `update ... where id = null` affects zero rows
-- and reports success.
-- -----------------------------------------------------------------------------

create or replace function admin_set_paid(p_player_id uuid, p_league_id bigint, p_paid boolean)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare v_entry bigint;
begin
  if not is_admin() then
    raise exception 'Only an admin can change payment status'
      using errcode = 'insufficient_privilege';
  end if;

  -- SECURITY DEFINER deliberately bypasses entries_insert_own's "before the
  -- league starts" condition. An admin taking cash from a latecomer mid-league
  -- should be able to enter them; a player entering themselves should not.
  insert into league_entries (league_id, player_id, paid)
  values (p_league_id, p_player_id, p_paid)
  on conflict (league_id, player_id) do update set paid = excluded.paid
  returning id into v_entry;

  return v_entry;
end;
$$;

revoke execute on function admin_set_paid(uuid, bigint, boolean) from anon, public;
grant execute on function admin_set_paid(uuid, bigint, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Removal, step one: mark. Reversible, destroys nothing.
-- -----------------------------------------------------------------------------

create or replace function admin_mark_for_deletion(p_player_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare v_when timestamptz;
begin
  if not is_admin() then
    raise exception 'Only an admin can remove a player'
      using errcode = 'insufficient_privilege';
  end if;
  -- Removing yourself by accident while holding the only admin account would
  -- lock everybody out of the panel permanently.
  if p_player_id = auth.uid() then
    raise exception 'You cannot remove your own account';
  end if;
  if (select is_admin from players where id = p_player_id) then
    raise exception 'Demote this player before removing them';
  end if;

  update players set pending_delete_at = now()
   where id = p_player_id and pending_delete_at is null
  returning pending_delete_at into v_when;

  if v_when is null then
    select pending_delete_at into v_when from players where id = p_player_id;
  end if;
  return v_when;
end;
$$;

create or replace function admin_cancel_deletion(p_player_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    raise exception 'Only an admin can restore a player'
      using errcode = 'insufficient_privilege';
  end if;
  update players set pending_delete_at = null where id = p_player_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Removal, step two: purge. Final.
--
-- Deletes the auth user. players.id references auth.users(id) ON DELETE CASCADE,
-- and predictions / chips / league_entries cascade from players, so one delete
-- takes the whole account with it and cannot leave an orphan behind.
--
-- Refuses anyone who was not marked first, so a mis-click cannot destroy an
-- account in one action.
-- -----------------------------------------------------------------------------

create or replace function admin_purge_player(p_player_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare v_name text; v_picks int; v_marked timestamptz;
begin
  if not is_admin() then
    raise exception 'Only an admin can remove a player'
      using errcode = 'insufficient_privilege';
  end if;
  if p_player_id = auth.uid() then
    raise exception 'You cannot remove your own account';
  end if;

  select username, pending_delete_at into v_name, v_marked
    from players where id = p_player_id;
  if v_name is null then
    raise exception 'No such player';
  end if;
  if v_marked is null then
    raise exception 'Mark % for removal first — purging is not a one-click action', v_name;
  end if;
  if (select is_admin from players where id = p_player_id) then
    raise exception 'Demote this player before removing them';
  end if;

  select count(*) into v_picks from predictions where player_id = p_player_id;

  delete from auth.users where id = p_player_id;

  return jsonb_build_object('username', v_name, 'picks_deleted', v_picks);
end;
$$;

revoke execute on function admin_mark_for_deletion(uuid), admin_cancel_deletion(uuid),
                          admin_purge_player(uuid)
  from anon, public;
grant execute on function admin_mark_for_deletion(uuid), admin_cancel_deletion(uuid),
                         admin_purge_player(uuid)
  to authenticated;

-- -----------------------------------------------------------------------------
-- 7. What the QR code actually charges.
--
-- The UPI QR at /public/qr-code.png is a FIXED-AMOUNT code — it has ₹500 encoded
-- in it, so scanning it prefills the amount and the player cannot get it wrong.
-- That is a real improvement over an open QR, and it comes with a trap: the
-- entry fee lives in `leagues.entry_fee` and can be changed per league from the
-- admin panel, while the amount in the QR image can only be changed by
-- generating a new image.
--
-- Change the fee for league 2 and forget the QR, and every player pays the old
-- amount while the pot and the payouts are computed from the new one. Nothing
-- would error; the money would simply be wrong.
--
-- So the admin records what the QR encodes, and the payment page refuses to show
-- the QR when the two disagree. One column to stop a silent accounting fault.
-- -----------------------------------------------------------------------------

alter table settings add column if not exists qr_amount integer
  check (qr_amount is null or qr_amount >= 0);

comment on column settings.qr_amount is
  'The rupee amount encoded in public/qr-code.png. When this does not equal the current league entry fee the payment page hides the QR and tells players to use the UPI ID instead. NULL means the QR carries no fixed amount.';

grant update (upi_id, upi_name, payment_note, qr_amount) on settings to authenticated;

-- -----------------------------------------------------------------------------
-- 8. A marked player is not worth announcing, and should not be chased for
--    picks either.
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
  v_total    int;
begin
  with claimed as (
    update players
       set announced_at = now()
     where announced_at is null
       and pending_delete_at is null
    returning username, full_name, created_at
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'username',  username,
           'full_name', full_name,
           'joined_at', created_at
         ) order by created_at), '[]'::jsonb)
    into v_signups
    from claimed;

  select count(*) into v_total from players where pending_delete_at is null;

  with claimed as (
    update league_entries le
       set paid_announced_at = now()
     where le.paid and le.paid_announced_at is null
       and exists (select 1 from players p
                    where p.id = le.player_id and p.pending_delete_at is null)
    returning le.player_id, le.league_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'username',    p.username,
           'full_name',   p.full_name,
           'league',      l.name,
           'paid_count',  cnt.paid_count,
           'pot',         l.entry_fee * cnt.paid_count,
           'prize_money', floor(l.entry_fee * cnt.paid_count
                                * (100 - (select admin_pc from prize_split where id)) / 100.0)
         ) order by p.username), '[]'::jsonb)
    into v_payments
    from claimed c
    join players p on p.id = c.player_id
    join leagues l on l.id = c.league_id
    cross join lateral (
      select count(*) as paid_count
        from league_entries le2
       where le2.league_id = c.league_id and le2.paid
    ) cnt;

  return jsonb_build_object(
    'signups',       v_signups,
    'payments',      v_payments,
    'total_players', v_total
  );
end;
$$;

revoke execute on function claim_announcements() from authenticated, anon, public;
