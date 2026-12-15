-- =============================================================================
-- Baawa Predictor League — one-shot health check.
-- Paste the whole thing into the Supabase SQL editor and run it.
-- Every row should say OK. Anything that says CHECK is the thing to fix.
-- Read-only: it changes nothing.
-- =============================================================================
with checks as (

  -- 1. Is migration 0011 (payment gate + names) actually applied?
  select 1 as n, 'migration 0011 — payment gate' as item,
         case when to_regprocedure('has_paid_entry()') is not null
               and exists (select 1 from information_schema.columns
                            where table_name='standings' and column_name='full_name')
              then 'OK' else 'CHECK — run db/migrations/0011_payment_gate_and_names.sql' end as verdict

  -- 2. Is migration 0012 (ESPN fallback) applied?
  union all select 2, 'migration 0012 — ESPN fallback',
         case when to_regprocedure('sync_espn_scores(jsonb)') is not null
               and to_regclass('team_aliases') is not null
              then 'OK' else 'CHECK — run db/migrations/0012_espn_score_fallback.sql' end

  -- 3. Fixtures loaded. 380 matches is a full Premier League season.
  union all select 3, 'fixtures loaded',
         case when (select count(*) from matches) = 380
              then 'OK — 380 fixtures'
              else 'CHECK — ' || (select count(*) from matches) || ' fixtures, expected 380' end

  -- 4. The six league windows must cover gameweeks 1-38 exactly once each.
  --    A gap or an overlap here is what silently loses fixtures.
  union all select 4, 'league windows cover GW1-38',
         case when (select count(*) from generate_series(1,38) g
                     where (select count(*) from leagues l
                             where g between l.first_gw and l.last_gw) <> 1) = 0
              then 'OK — six windows, no gaps, no overlaps'
              else 'CHECK — ' || (select string_agg(g::text, ', ')
                                    from generate_series(1,38) g
                                   where (select count(*) from leagues l
                                           where g between l.first_gw and l.last_gw) <> 1)
                   || ' covered by no league, or by more than one' end

  -- 5. Has the cron run recently? Every sync rewrites all 380 rows, so this is
  --    the timestamp of the last successful tick.
  union all select 5, 'last sync',
         case when (select max(updated_at) from matches) is null
                then 'CHECK — nothing has ever synced'
              when (select max(updated_at) from matches) > now() - interval '45 minutes'
                then 'OK — ' || to_char((select max(updated_at) from matches)
                                          at time zone 'Asia/Kolkata', 'DD Mon HH24:MI') || ' IST'
              else 'CHECK — last sync ' || to_char((select max(updated_at) from matches)
                                          at time zone 'Asia/Kolkata', 'DD Mon HH24:MI')
                   || ' IST. Is the cron-job.org job firing?' end

  -- 6. Entry fee set on the league that is running or about to run.
  union all select 6, 'entry fee',
         coalesce((select case when entry_fee > 0
                          then 'OK — ' || entry_fee || ' on ' || name
                          else 'CHECK — entry fee is 0 on ' || name end
                     from leagues
                    where status in ('active','open','upcoming')
                    order by sequence limit 1),
                  'CHECK — no active or upcoming league')

  -- 7. UPI details, or nobody can pay.
  union all select 7, 'UPI details',
         case when (select upi_id from settings) is not null
               and (select upi_name from settings) is not null
              then 'OK — ' || (select upi_id from settings)
              else 'CHECK — upi_id / upi_name empty in settings' end

  -- 8. At least one admin, and who.
  union all select 8, 'admins',
         case when (select count(*) from players where is_admin) > 0
              then 'OK — ' || (select string_agg(username, ', ' order by username)
                                 from players where is_admin)
              else 'CHECK — no admin, nobody can mark anyone paid' end

  -- 9. Who still cannot play. An unpaid entry is refused every write.
  union all select 9, 'unpaid entries',
         coalesce((select case
                     when count(*) = 0
                       then 'CHECK — nobody has entered the current league yet'
                     when count(*) filter (where not le.paid) = 0
                       then 'OK — all ' || count(*) || ' entrants marked paid'
                     else 'CHECK — ' || count(*) filter (where not le.paid)
                          || ' of ' || count(*) || ' entrants unpaid: '
                          || string_agg(p.username, ', ') filter (where not le.paid) end
                     from league_entries le
                     join players p on p.id = le.player_id
                    where le.league_id = (select id from leagues
                                           where status in ('active','open','upcoming')
                                           order by sequence limit 1)),
                  'CHECK — no active or upcoming league')

  -- 10. Telegram announcements: migration applied, and nothing stuck.
  --     A backlog means Vercel cannot reach the bot — usually TELEGRAM_BOT_TOKEN
  --     or TELEGRAM_CHAT_ID unset, or a token revoked in BotFather.
  union all select 10, 'telegram announcements',
         case when to_regprocedure('claim_announcements()') is null
                then 'CHECK — run db/migrations/0013_announcements.sql'
              when (select count(*) from players where announced_at is null)
                 + (select count(*) from league_entries where paid and paid_announced_at is null) = 0
                then 'OK — nothing waiting to be announced'
              else 'CHECK — '
                   || (select count(*) from players where announced_at is null) || ' signup(s), '
                   || (select count(*) from league_entries where paid and paid_announced_at is null)
                   || ' payment(s), '
                   || (select count(*) from match_changes where announced_at is null)
                   || ' fixture move(s) unannounced. Is the bot reachable from Vercel?' end

  -- 11. The QR image and the entry fee must agree, or everyone pays the wrong
  --     amount. The QR encodes a fixed sum and can only be changed by making a
  --     new image; the fee is a column anyone with the admin panel can edit.
  union all select 11, 'QR amount vs entry fee',
         case when to_regprocedure('admin_roster(bigint)') is null
                then 'CHECK — run db/migrations/0014_roster_and_removal.sql'
              when (select qr_amount from settings) is null
                then 'OK — no fixed amount recorded for the QR'
              when (select qr_amount from settings)
                 = (select entry_fee from leagues
                     where status in ('active','open','upcoming')
                     order by sequence limit 1)
                then 'OK — QR and fee both ' || (select qr_amount from settings)
              else 'CHECK — QR charges ' || (select qr_amount from settings)
                   || ' but the fee is '
                   || (select entry_fee from leagues where status in ('active','open','upcoming')
                        order by sequence limit 1)
                   || '. The payment page is hiding the QR until they match.' end

  -- 12. Anyone marked for removal but not yet deleted.
  union all select 12, 'pending removals',
         case when (select count(*) from players where pending_delete_at is not null) = 0
              then 'OK — nobody waiting to be deleted'
              else 'CHECK — ' || (select string_agg(username, ', ' order by username)
                                    from players where pending_delete_at is not null)
                   || ' removed but not yet deleted. Purge or restore them.' end

  -- 13. Fixtures the schedule has disturbed. Neither is an error, but both are
  --     things an admin should know about rather than discover in the group.
  union all select 13, 'schedule changes',
         case when to_regprocedure('admin_move_match(bigint,integer)') is null
                then 'CHECK — run db/migrations/0016_schedule_changes.sql'
              when (select count(*) from matches where status = 'postponed') = 0
               and (select count(*) from matches where gameweek_pinned) = 0
                then 'OK — nothing postponed, nothing pinned'
              else 'NOTE — '
                   || (select count(*) from matches where status = 'postponed') || ' postponed, '
                   || (select count(*) from matches where gameweek_pinned)
                   || ' pinned to a gameweek by hand' end

  -- 14. Team aliases seeded, so ESPN's shortened club names resolve.
  union all select 14, 'team aliases',
         case when (select count(*) from team_aliases) >= 20
              then 'OK — ' || (select count(*) from team_aliases) || ' aliases'
              else 'CHECK — only ' || (select count(*) from team_aliases) || ' aliases seeded' end

  -- 15. Odds. Two separate questions, deliberately: whether the fetch is
  --     running at all, and whether it is finding fixtures to price. A feed
  --     that answers every time but matches nothing looks healthy from the
  --     outside and shows an empty bar to every player.
  union all select 15, 'odds fetch',
         case when to_regprocedure('odds_due()') is null
                then 'CHECK — run db/migrations/0021_match_odds.sql'
              when (select odds_refreshed_at from settings) is null
                then 'CHECK — odds have never been fetched. Is ODDS_API_KEY set in Vercel?'
              when (select odds_refreshed_at from settings) < now() - interval '2 days'
                then 'CHECK — last fetched '
                     || date_trunc('hour', now() - (select odds_refreshed_at from settings))
                     || ' ago. The key may have expired or the allowance run out.'
              else 'OK — last fetched '
                   || to_char((select odds_refreshed_at from settings)
                              at time zone 'Asia/Kolkata', 'DD Mon HH24:MI') || ' IST' end

  union all select 16, 'odds coverage',
         case when to_regprocedure('odds_due()') is null
                then 'CHECK — run db/migrations/0021_match_odds.sql'
              when (select count(*) from matches
                     where kickoff between now() and now() + interval '7 days'
                       and status <> 'finished') = 0
                then 'OK — no fixtures in the next week to price'
              else (select case when priced = 0
                      then 'CHECK — none of the ' || total
                           || ' fixtures in the next week are priced. Unmatched club names?'
                      else 'OK — ' || priced || ' of ' || total
                           || ' fixtures in the next week are priced' end
                      from (select count(*) as total,
                                   count(*) filter (where odds_home is not null) as priced
                              from matches
                             where kickoff between now() and now() + interval '7 days'
                               and status <> 'finished') x) end

  -- 17. The real league table. Distinct from the odds check above: this one
  --     uses the football-data key, which is also what fetches the fixtures —
  --     so a failure here and healthy fixtures means the standings endpoint
  --     specifically, not the key.
  union all select 17, 'league table',
         case when to_regclass('pl_standings') is null
                then 'CHECK — run db/migrations/0023_standings_and_form.sql'
              when (select count(*) from pl_standings) = 0
                then 'CHECK — no table stored yet. It fills on the first sync after the season starts.'
              when (select standings_refreshed_at from settings) < now() - interval '6 hours'
                then 'CHECK — table last refreshed '
                     || date_trunc('hour', now() - (select standings_refreshed_at from settings))
                     || ' ago'
              else 'OK — ' || (select count(*) from pl_standings) || ' clubs, '
                   || (select count(*) from club_form) || ' with form' end
)
select item, verdict from checks order by n;
