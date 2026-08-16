-- =============================================================================
-- Migration 0010 — match stats cache, and league settings
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Cached ESPN match stats.
--
-- Fetched by the browser (ESPN serves these open for public embeds) and written
-- here so the second person to open a match doesn't hit ESPN again. Insert is
-- allowed to any player, but ONLY for a match that has actually finished — so
-- the cache cannot be primed with junk for a game that hasn't been played.
--
-- There is no update policy: a row is written once. If ESPN corrects something,
-- an admin deletes the row and it refetches.
-- -----------------------------------------------------------------------------

create table match_stats (
  match_id      bigint primary key references matches(id) on delete cascade,
  espn_event_id text,
  payload       jsonb not null,
  fetched_at    timestamptz not null default now()
);

alter table match_stats enable row level security;

create policy match_stats_read on match_stats
  for select to authenticated using (true);

create policy match_stats_insert on match_stats
  for insert to authenticated
  with check (exists (
    select 1 from matches m where m.id = match_id and m.status = 'finished'
  ));

create policy match_stats_admin_delete on match_stats
  for delete to authenticated using (is_admin());

revoke all on match_stats from authenticated;
grant select, delete on match_stats to authenticated;
grant insert (match_id, espn_event_id, payload) on match_stats to authenticated;

-- -----------------------------------------------------------------------------
-- Settings — one row, admin-editable. Currently just the payment details, which
-- were hardcoded in the World Cup build and therefore needed a deploy to change.
-- -----------------------------------------------------------------------------

create table settings (
  id           boolean primary key default true check (id),
  upi_id       text,
  upi_name     text,
  payment_note text
);
insert into settings default values;

alter table settings enable row level security;

create policy settings_read on settings
  for select to authenticated using (true);

create policy settings_admin_update on settings
  for update to authenticated
  using (is_admin()) with check (is_admin());

revoke all on settings from authenticated;
grant select on settings to authenticated;
grant update (upi_id, upi_name, payment_note) on settings to authenticated;
