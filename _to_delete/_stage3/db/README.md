# Baawa Predictor League — database

Premier League 2026-27. Postgres / Supabase.

```
migrations/0001_initial_schema.sql            schema, RLS, scoring function, seed leagues
migrations/0002_lock_window_and_tiebreak.sql 60-minute lock, reveal-at-lock, agreed tiebreak
migrations/0003_payouts_and_chat_publication.sql tied-prize splitting, picks published to chat
migrations/0004_sideline.sql                 the Sideline feed, ported from the World Cup build
migrations/0005_sync.sql                     fixture sync, league mapping, sync_all()
migrations/0006_players_and_auth.sql         profiles, case-insensitive usernames, history view
src/lib/supabase.js                          browser client (anon key only)
src/services/auth.js                         username + PIN over Supabase Auth
src/contexts/AuthContext.jsx                 session state, false-eviction bug designed out
src/services/predictions.js                  data layer — picks, chips, standings
src/pages/Predictions.jsx                    score entry, joker + wildcard, 60-min lock
src/pages/Leaderboard.jsx                    per-league standings and prize pool
api/sync.js                                  Vercel cron route -> football-data.org -> sync_all()
api/keepalive.js                             daily Supabase keep-alive ping
tests/01_scoring_and_constraints.sql         scoring, constraints, RLS
tests/02_lock_window_and_tiebreak.sql        lock window, pick reveal, tiebreak order
tests/03_payouts_and_publication.sql         tied payouts, chat queue
tests/04_sideline.sql                        pick sheets, feed permissions, rate limit
tests/05_sync.sql                            upsert, TV moves, score preservation, sync_all
tests/06_players_and_auth.sql                usernames, signup trigger, anon access, views
00_supabase_stub.sql                 local stand-in for auth.users + auth.uid(); DO NOT run on Supabase
run_tests.sh                         rebuild a scratch db and run everything
```

## Applying to Supabase

Run `migrations/0001_initial_schema.sql` only. `00_supabase_stub.sql` exists purely so
the suite can run against a plain local Postgres — Supabase already provides `auth.users`,
`auth.uid()` and the `anon` / `authenticated` / `service_role` roles.

## What the suite proves

| | |
|---|---|
| Scoring matrix | all six point values — 0, 2 (wildcard save), 3, 5, 6 (jokered outcome), 10 (jokered exact) — plus a correctly-predicted draw |
| Idempotency | a second `recalculate_scores()` changes zero rows; no gate, safe to call on every sync |
| Two jokers in one gameweek | rejected by unique constraint |
| Joker + wildcard on one match | rejected by unique constraint |
| Chip on a match outside its gameweek | rejected by composite foreign key |
| Duplicate prediction | rejected by unique constraint |
| Standings | totals and rank correct; a player with zero picks still appears, ranked last |
| Player writing their own `points` | denied by column-level grant |
| Editing a pick after kickoff | blocked by RLS |
| Pick placed with >60 min to kickoff | accepted |
| Pick placed inside the 60-minute window | rejected |
| Editing or chipping inside the window | rejected |
| Reading a rival's pick before lock | hidden by RLS |
| Reading a rival's pick after lock | visible |
| Tiebreak order | points → exact → correct outcomes → joker points, verified with three players level on points |
| Wildcard save counted as a correct outcome | it is not — verified |
| Tied prizes | pooled and split: 1st×2, 2nd×2, 3rd×2 and 1st×3 all verified against a 2000 pot |
| Payout reconciliation | player payouts + admin/rounding row = the pot exactly |
| Chat queue | only locked, unpublished, non-postponed matches appear; publishing dequeues |
| Player writing `picks_published_at` | denied |
| Pick sheet contents | every paid entrant listed, non-pickers included, joker marked, sorted by username |
| Pick sheet posted twice | prevented, by both bookkeeping and a unique index |
| Sideline rate limit | enforced server side in the RLS policy, not just in React |
| Posting as another player | rejected |
| Forging a system pick sheet | rejected |
| Editing another player's message | blocked |
| Fixture upsert | re-syncing updates in place, never duplicates |
| Gameweek → league mapping | GW30 → Late Winter, GW31 → The Run-In |
| TV moving a fixture | kickoff updated on the existing row, `lock_at` follows |
| Feed returning a null score | existing score preserved, not wiped |
| Manual score correction | survives the next sync |
| Empty sync payload | still rescores — no force-rescore endpoint needed |
| Fixture outside every league range | counted and reported, not silently dropped |
| Usernames differing only by case | rejected — the World Cup would have allowed both |
| Signup with a taken username | auth user rolls back too, no orphaned login |
| Anonymous username check | works without a session; cannot enumerate players |
| `player_profiles` view | does not expose `is_admin` |
| `player_history` | complete leagues only |

## Ported from the World Cup build

`0004_sideline.sql` reproduces `src/pages/Sidelines.jsx`, `api/send-chat-message.js` and
`postLockMessages()` in `api/sync-results.js`. Same feature, three fixes carried across:

1. **Self-healing publication.** The original looked for matches locking inside a 35-minute
   window around the cron tick, so a missed run meant that sheet was never posted. The new
   one asks "locked and not yet posted", so a missed tick posts late instead of never.
2. **No 2000-character ceiling.** The original built the sheet as one text blob capped at
   `MAX_SYSTEM_TEXT_LEN = 2000`. At roughly 20 characters per player that cap is reached
   around 90 players — inside the stated 100-player limit, where sheets would have silently
   stopped posting. Structured JSON has no ceiling.
3. **Server-side rate limit.** The original enforced its 3-second cooldown in React state
   only, so anyone could POST straight to the endpoint and flood the feed.

Also: the whole chat lived in a single Firestore document holding a `messages` array, so
every new message re-delivered the entire history to every client and "load earlier"
re-downloaded all of it. Rows and an index now.

## Agreed rules

- **Scoring** — outcome 3, exact 5. Joker doubles (6 / 10). Wildcard floors a wrong pick at 2.
- **Lock** — predictions and chips freeze 60 minutes before kickoff, and all picks become
  publicly visible at that same moment.
- **Tiebreak** — points → most exact scores → most correct outcomes → most joker points.
  A wildcard save scores 2 but was a *wrong* pick and does not count as a correct outcome.
- **Admin plays** and takes 15% of the pot. State this in the player-facing rules.
- **Ties split the prize.** A tied rank group pools the prize positions it occupies and
  divides equally: two tied for 1st take (50+25)/2 = 37.5% each and the next player is
  3rd on 10%. Three tied for 1st pool the whole podium at 28.33% each and nobody else
  is paid. Payouts floor to whole rupees; the remainder shows on the `(admin + rounding)`
  row rather than disappearing.
- **Picks are published to the sideline chat at lock.** This discloses nothing new —
  RLS already makes every pick public at `lock_at`.

## Environment

```
VITE_SUPABASE_URL            project URL (client)
VITE_SUPABASE_ANON_KEY       anon key (client) — safe to bundle
SUPABASE_URL                 project URL (server)
SUPABASE_SERVICE_ROLE_KEY    server only — never expose to the client
FOOTBALL_DATA_KEY            football-data.org
SYNC_SECRET                  shared with cron-job.org, sent as x-sync-secret
```

In the Supabase dashboard: **disable email confirmation** (Auth → Providers → Email).
The synthetic `username@bpl.internal` addresses can never receive mail. Leave auth rate
limiting on — it is what makes a 6-digit PIN acceptable.

Two cron-job.org jobs: `/api/sync` every 15-30 min, `/api/keepalive` daily.
Turn on failure notifications for the keep-alive one — see the note in that file.

## Running a league

```sql
select recalculate_scores(<league_id>);   -- idempotent, call as often as you like
select * from league_payouts(<league_id>); -- final rupee amounts, ties handled
select * from chat_pending_picks;          -- matches whose picks are due to post
select * from match_picks where match_id = <id>;  -- the picks themselves
```

Mark every entry `paid` before a league starts: `league_payouts` ranks and pays over
paid entries only, so an unpaid player would be skipped in the money while still
appearing on the public leaderboard.

## Frontend notes

The brand is the **Mountain Dark** palette in `src/index.css` — `--summit` background,
`--glacier` (#38BDF8) accent, `--ember` (#FB923C) for scores and prizes. The
Ink/Forest/Cream/Clay names in the handoff doc are legacy aliases now pointing at it.

Ported behaviour, unchanged so it feels the same: 800ms debounced auto-save with no
save button, `Saving… / ✓ Saved / ⚠ Error` bottom-right of each card, 52×52 mono score
inputs, countdown that switches to seconds inside the final hour, refetch on tab focus
throttled to 5 minutes.

Changed:

- **The lock is enforced by the database.** `isMatchLocked` in the service layer is
  cosmetic — it greys out an input. The real rule is an RLS policy on `matches.lock_at`,
  so a stale tab or a devtools console cannot write a late pick. In the World Cup build
  the 60-minute lock existed *only* in React.
- **Placing a chip is one upsert** onto a unique constraint, so moving a joker is atomic.
  `toggleJoker` used to read, decide, then write, with no transaction.
- **Standings come from the server.** The old page recomputed the leaderboard in the
  browser and wrote the result back to `cache/leaderboard` from the client, so standings
  were only as correct as whoever loaded the page last.
- **One denominator for prizes.** The banner shows the total pot and each place as a
  percentage of it. The old page showed `players × 500 × 0.9` and percentages of that.

## Open

- The admin holds the service key, which bypasses every RLS policy. Keep that key in the
  Vercel sync job and cron only — never in a client the admin plays from.
- Which chat platform the publication job posts to, and the message format.
