-- =============================================================================
-- Migration 0008 — admin capabilities, and the reads the remaining pages need
--
-- Admin actions go through RLS rather than a privileged API route. That keeps
-- the service_role key confined to the cron job: an admin browsing the site uses
-- the same anon key as everyone else, and the database decides what they may do.
-- If the admin's browser held the service key instead, every anti-cheat policy
-- in the schema would be void for the one person who most needs to be above
-- suspicion.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- is_admin()
--
-- SECURITY DEFINER on purpose. A policy on `players` that queried `players` to
-- find out whether you are an admin would recurse infinitely; reading it through
-- a definer function breaks the cycle.
-- -----------------------------------------------------------------------------

create or replace function is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select p.is_admin from players p where p.id = auth.uid()), false);
$$;

grant execute on function is_admin() to authenticated;

-- -----------------------------------------------------------------------------
-- Correcting results.
--
-- The feed is right almost always; "almost" is why this exists. A corrected
-- score propagates on the next recalculate_scores() with no gate to fight —
-- the World Cup needed a separate force-rescore endpoint for exactly this.
-- -----------------------------------------------------------------------------

create policy matches_admin_update on matches
  for update to authenticated
  using (is_admin()) with check (is_admin());

grant update (home_score, away_score, status) on matches to authenticated;

-- -----------------------------------------------------------------------------
-- Marking entries paid, and setting up a league.
-- -----------------------------------------------------------------------------

create policy entries_admin_update on league_entries
  for update to authenticated
  using (is_admin()) with check (is_admin());

grant update (paid) on league_entries to authenticated;

create policy leagues_admin_update on leagues
  for update to authenticated
  using (is_admin()) with check (is_admin());

grant update (name, entry_fee, status) on leagues to authenticated;

-- Admins may fix another player's username or name.
create policy players_admin_update on players
  for update to authenticated
  using (is_admin()) with check (is_admin());

-- NOTE THE OMISSION: is_admin is NOT granted here.
--
-- 0001 already gives every player `players_update_own` — the right to update
-- their own row. Adding is_admin to this column grant would combine with that
-- policy to let ANY player run `update players set is_admin = true where
-- id = auth.uid()` and promote themselves. RLS would wave it through, because
-- it really is their own row. Column grants and row policies have to be read
-- together, and here the two are individually reasonable and jointly a hole.
--
-- Promotion therefore goes through a function with its own check, below.
grant update (username, full_name) on players to authenticated;

create or replace function admin_set_admin(p_player_id uuid, p_is_admin boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    raise exception 'Admins only.' using errcode = '42501';
  end if;
  -- Refuse to remove the last admin; locking yourself out of your own league
  -- would mean a trip to the SQL editor to get back in.
  if p_is_admin = false
     and (select count(*) from players where is_admin) <= 1
     and (select is_admin from players where id = p_player_id) then
    raise exception 'That is the only admin left.' using errcode = '23514';
  end if;
  update players set is_admin = p_is_admin where id = p_player_id;
end;
$$;

grant execute on function admin_set_admin(uuid, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- Rescoring on demand.
--
-- A separate wrapper rather than granting recalculate_scores() directly: that
-- function is also called by sync_all() under the service role, where
-- auth.uid() is NULL, so an is_admin() check inside it would break the cron.
-- -----------------------------------------------------------------------------

create or replace function admin_rescore(p_league_id bigint)
returns integer
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    raise exception 'Admins only.' using errcode = '42501';
  end if;
  return recalculate_scores(p_league_id);
end;
$$;

grant execute on function admin_rescore(bigint) to authenticated;

create or replace function admin_publish_picks()
returns integer
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    raise exception 'Admins only.' using errcode = '42501';
  end if;
  return publish_locked_picks();
end;
$$;

grant execute on function admin_publish_picks() to authenticated;

-- -----------------------------------------------------------------------------
-- Who has picked, and who hasn't.
--
-- Counts only — never scorelines — so this cannot be used to peek at an unlocked
-- pick. Restricted to your own row unless you are an admin, so it drives both
-- the "picks left" nudge and the admin's chase-up list from one place.
-- -----------------------------------------------------------------------------

create view pick_status as
select le.league_id,
       m.gameweek,
       pl.id       as player_id,
       pl.username,
       count(m.id)::integer                  as matches,
       count(p.id)::integer                  as picks_made,
       (count(m.id) - count(p.id))::integer  as picks_left
  from league_entries le
  join players pl   on pl.id = le.player_id
  join matches m    on m.league_id = le.league_id
  left join predictions p
         on p.match_id = m.id and p.player_id = le.player_id
 where is_admin() or pl.id = auth.uid()
 group by le.league_id, m.gameweek, pl.id, pl.username;

grant select on pick_status to authenticated;

-- -----------------------------------------------------------------------------
-- The Sideline needs author usernames alongside each message. Joining players
-- from the client would work, but this keeps it to one request and one shape.
-- -----------------------------------------------------------------------------

create view sideline_feed
with (security_invoker = true) as
select sm.id, sm.kind, sm.author_id, pl.username as author_name,
       sm.body, sm.reaction, sm.match_id, sm.league_id, sm.payload,
       sm.created_at, sm.edited_at, sm.deleted_at
  from sideline_messages sm
  left join players pl on pl.id = sm.author_id;

grant select on sideline_feed to authenticated;
