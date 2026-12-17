# Baawa Predictor League

A Premier League score-prediction app for a private league of friends. Everyone predicts every match, scores points for correct results and exact scorelines, and competes across six short leagues through the 2026-27 season, each with its own entry fee and prize pot.

Live at [baawa-predictor-league.vercel.app](https://baawa-predictor-league.vercel.app). Visitors who aren't signed in get a read-only view of the leaderboard.

## How it plays

- **Scoring:** exact score 5 points, correct result 3.
- **Joker:** one per gameweek. It doubles one match (10 for an exact score, 6 for a correct result).
- **Wildcard:** one per gameweek. A wrong prediction on that match still scores 2.
- **Lock:** predictions and chips lock 60 minutes before kickoff. Everyone's picks become visible at that moment.
- **Tiebreak:** points, then exact scores, then correct results, then joker points. Players level on all four share the place and split its prize.
- **Leagues:** the season is split into six leagues at the international breaks. Each one sets its own entry fee and prize split, and the table pays out at the end of each league.

## Features

- Predictions that auto-save, with chips and a countdown to each lock
- Leaderboard with rank movement since the last gameweek, the prize pool and final payouts
- The real Premier League table and form guide, bookmaker odds on fixtures, and an "upset of the gameweek" card
- The Sideline: a group feed where every match's pick sheet is posted when it locks
- Player profiles and points history
- Admin panel for the roster, payments, PIN resets and signups
- Telegram alerts for signups, payments and fixture moves
- Installable on a phone as a PWA

## Stack

- **Frontend:** React 18, Vite, React Router
- **Backend:** Supabase (Postgres 16, Auth, row-level security, Storage)
- **Hosting:** Vercel, for the static site and the serverless functions in `api/`
- **Data:** football-data.org for fixtures and the league table, the ESPN scoreboard for results, the-odds-api for odds
- **Scheduling:** cron-job.org calls the sync every 15 minutes

## How it's built

The database is the source of truth. Scoring, the 60-minute lock, chip rules, tiebreaks, standings and payouts are all enforced in Postgres through functions, constraints and row-level security, not in the browser. A stale tab or a devtools console can't write a late pick or change anyone's points. The browser only ever holds the Supabase anon key; the service key lives in Vercel's server-side environment.

Sign-in is a username and a 6-digit PIN on top of Supabase Auth. Each account uses a synthetic `username@bpl.internal` address, and the PIN is stored hashed by Supabase, so nobody (admin included) can read it back.

## Layout

```
src/              React app: pages, components, services, utils
api/              Vercel functions: sync, keepalive, notify, admin PIN reset
db/migrations/    the schema, numbered and applied in order
db/tests/         SQL test suites
db/ops/           diagnostics and admin queries for the Supabase SQL editor
db/setup.sql      every migration in one file, for a fresh project
scripts/          smoke test, API tests, stadium art fetcher
public/           icons, PWA manifest, tile art
stadium-art/      photo credits (the photos themselves live in Supabase Storage)
```

## Running it locally

```
npm install
cp .env.example .env     # then fill in the values
npm run dev
```

Environment variables (see `.env.example`):

| Variable | Where | What |
|---|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | browser | Supabase project URL and anon key |
| `VITE_TURNSTILE_SITE_KEY` | browser | optional; Cloudflare Turnstile site key for the human check on login and signup. The secret key goes in Supabase, not here |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | server only | used by the functions in `api/`; never give this a `VITE_` prefix |
| `FOOTBALL_DATA_KEY` | server only | football-data.org |
| `SYNC_SECRET` | server only | sent by the cron job as the `x-sync-secret` header |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | server only | admin alerts |
| `ODDS_API_KEY` | server only | optional; without it the odds bar just doesn't show |

## Tests

```
npm run db:test   # needs a local Postgres 16 with psql and createdb on the PATH
npm run lint
```

`db:test` builds a scratch database called `bpl_test`, applies every migration on top of a small stand-in for Supabase's `auth` schema, and runs every suite in `db/tests/`. The suites cover scoring, the lock window, chip rules, row-level security, tied payouts, the fixture sync and the leaderboard.

## Deploying

1. Create a Supabase project. Run `db/setup.sql` in the SQL editor; it holds every migration. (After adding a migration, `db/build_setup.sh` regenerates it.) Under Auth, turn email confirmation off (the synthetic addresses can't receive mail) and leave rate limiting on, because that's what makes a 6-digit PIN safe.
2. Import the repo into Vercel and set the environment variables above.
3. On cron-job.org, call `GET /api/sync` every 15 minutes with the `x-sync-secret` header, and `GET /api/keepalive` once a day.

Never run `db/00_supabase_stub.sql` on Supabase. It only exists so the tests can run on plain Postgres.

## Credits

Stadium photographs are used under Creative Commons licences; the photographers are credited in [`stadium-art/CREDITS.md`](stadium-art/CREDITS.md).
