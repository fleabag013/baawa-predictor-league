-- Put a deleted player's Early Doors history back, from the pick sheets.
--
-- BEFORE running this the player must have signed up again, so there is a
-- new account to attach the history to. Ideally with the SAME username.
--
-- >>> SET THE TWO NAMES BELOW AND NOTHING ELSE. <<<
--   old_name  the username as it appears on the pick sheets (find_deleted.sql)
--   new_name  the username of the new account (same, if they reused it)
--
-- What it restores, for every league they appear on a sheet for:
--   * the league entry, as PAID — the sheets only ever listed paid players
--   * every scoreline they picked
--   * every joker and wildcard
-- then rescoring that league, so points, ranks and payouts come back.
--
-- What it cannot restore: anything never published. A match whose sheet was
-- never posted (postponed, or the cron missed it and nobody published) has no
-- record, and the check at the end shows the count.
--
-- Safe to run twice: everything is "on conflict do nothing". The DO block is
-- all-or-nothing, so an error part-way leaves nothing half-restored.

drop table if exists _restore;
create temp table _restore as
select 'OLD_USERNAME'::text as old_name,      -- <<< as on the pick sheets
       'NEW_USERNAME'::text as new_name;      -- <<< the new account

do $$
declare v_old text; v_new text; v_pid uuid; v_lg record;
begin
  select old_name, new_name into v_old, v_new from _restore;

  select id into v_pid from players where lower(username) = lower(v_new);
  if v_pid is null then
    raise exception 'No account called "%" — they need to sign up again first', v_new;
  end if;

  if not exists (
    select 1 from sideline_messages sm, jsonb_array_elements(sm.payload->'picks') p
     where sm.kind = 'picks' and lower(p->>'username') = lower(v_old)
  ) then
    raise exception '"%" is on no pick sheet — check the spelling against find_deleted.sql', v_old;
  end if;

  -- 1. Entries. paid_announced_at is stamped so the sync does not post
  --    "<name> has paid" to the group for a league that finished weeks ago.
  insert into league_entries (league_id, player_id, paid, paid_announced_at, joined_at)
  select distinct sm.league_id, v_pid, true, now(), coalesce(l.starts_at, now())
    from sideline_messages sm
    join leagues l on l.id = sm.league_id,
         jsonb_array_elements(sm.payload->'picks') p
   where sm.kind = 'picks' and lower(p->>'username') = lower(v_old)
  on conflict (league_id, player_id) do update set paid = true;

  -- 2. Predictions. Stamped an hour before kickoff, i.e. "before the lock",
  --    which is the only thing that was ever true about when they were made.
  insert into predictions (match_id, player_id, home_score, away_score,
                           submitted_at, updated_at)
  select m.id, v_pid, (p->>'home')::int, (p->>'away')::int,
         m.kickoff - interval '61 minutes', m.kickoff - interval '61 minutes'
    from sideline_messages sm
    join matches m on m.id = sm.match_id,
         jsonb_array_elements(sm.payload->'picks') p
   where sm.kind = 'picks' and lower(p->>'username') = lower(v_old)
     and p->>'home' is not null
  on conflict (match_id, player_id) do nothing;

  -- 3. Chips, after predictions — 0032 refuses a chip with nothing under it.
  insert into chips (league_id, player_id, gameweek, kind, match_id, placed_at)
  select m.league_id, v_pid, m.gameweek, p->>'chip', m.id,
         m.kickoff - interval '61 minutes'
    from sideline_messages sm
    join matches m on m.id = sm.match_id,
         jsonb_array_elements(sm.payload->'picks') p
   where sm.kind = 'picks' and lower(p->>'username') = lower(v_old)
     and p->>'chip' in ('joker','wildcard')
     and p->>'home' is not null
  on conflict do nothing;

  -- 4. Rescore every league they were in. The only writer of points.
  for v_lg in select distinct league_id from league_entries where player_id = v_pid loop
    perform recalculate_scores(v_lg.league_id);
  end loop;
end $$;

-- The receipt: what they have now, league by league, next to the table.
select l.name                                         as league,
       pl.username,
       le.paid,
       (select count(*) from predictions pr join matches m on m.id = pr.match_id
         where pr.player_id = pl.id and m.league_id = l.id)        as picks,
       (select count(*) from chips c
         where c.player_id = pl.id and c.league_id = l.id)         as chips,
       s.points,
       s.rank,
       (select count(*) from matches m
         where m.league_id = l.id and m.status <> 'postponed'
           and not exists (select 1 from sideline_messages sm
                            where sm.kind = 'picks' and sm.match_id = m.id)
           and m.lock_at <= now())                                  as matches_with_no_sheet
  from players pl
  join league_entries le on le.player_id = pl.id
  join leagues l         on l.id = le.league_id
  left join standings s  on s.player_id = pl.id and s.league_id = l.id
 where lower(pl.username) = lower((select new_name from _restore))
 order by l.sequence;
