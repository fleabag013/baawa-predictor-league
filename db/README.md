# Database

Postgres 16 on Supabase. The database is where the rules live: scoring, the lock, chips, tiebreaks, standings and payouts are all enforced here, so the app can't get them wrong and a player can't get around them.

## What's here

```
migrations/          the schema, numbered; each one applies on top of the last
tests/               SQL test suites, one per area
ops/                 diagnostics and admin queries to paste into the Supabase SQL editor
setup.sql            every migration in one file, for a fresh project (generated)
build_setup.sh       regenerates setup.sql from migrations/
seed_backdrops.sql   one-off seed for the club backdrop images
00_supabase_stub.sql local stand-in for Supabase's auth schema and default grants; tests only
run_tests.sh         builds a scratch database and runs every suite
```

## Applying it

**A fresh Supabase project:** paste `setup.sql` into the SQL editor and run it. Then, under Authentication:

- Email provider on, email confirmation **off**. Accounts use synthetic `username@bpl.internal` addresses that can't receive mail.
- Leave rate limiting on. It's what makes a 6-digit PIN safe.
- Leave the password rules permissive, or numeric PINs will be rejected and nobody can sign up.

**An existing project:** run each new migration in the SQL editor, in order, before deploying any frontend change that relies on it. If the app ships first, it will ask for columns that aren't there yet.

**After adding a migration:** run `./build_setup.sh` so `setup.sql` includes it.

Never run `00_supabase_stub.sql` on Supabase.

## Tests

```
npm run db:test      # or: cd db && ./run_tests.sh
```

This needs a local Postgres with `psql`, `createdb` and `dropdb` on the PATH. It rebuilds a database called `bpl_test`, applies the stub and every migration, and runs every suite. Each suite prints `SUITE n PASSED` and stops at the first failed assertion.

| Suite | Covers |
|---|---|
| 01-03 | scoring matrix, constraints, row-level security, the lock window, tiebreak order, tied payouts |
| 04 | the Sideline feed and pick sheets posted at lock |
| 05, 07, 11, 26 | fixture sync, upserts, the ESPN results feed, a lagging feed can't un-finish a match |
| 06, 09 | usernames, signup, login surviving a username change |
| 08, 13 | admin powers and their guards, the roster and player removal |
| 10, 29 | the payment gate, and paying for one league not paying for the next |
| 12, 16, 21 | Telegram announcements and fixture-move alerts |
| 14, 15 | moved and rescheduled matches |
| 17, 23 | club badges and backdrops |
| 18, 32, 33 | bookmaker odds, the monthly odds allowance, every UPDATE having a WHERE |
| 19, 20 | past picks on profiles, the real league table and form guide |
| 22, 31 | the pot, and each league's own prize split |
| 24 | closing signups |
| 25 | upset of the gameweek |
| 27, 35 | what a signed-out visitor can see, and that no view can be written through |
| 28 | a chip needs a prediction under it |
| 30, 34 | the live leaderboard lists paid entries; rank movement since the last gameweek |

## The rules, as the database enforces them

- **Scoring:** correct result 3, exact score 5. A joker doubles one match per gameweek (6 or 10). A wildcard floors one wrong prediction per gameweek at 2. Points are written only by `recalculate_scores()`; players can't write their own.
- **Lock:** predictions and chips can't be placed or changed within 60 minutes of kickoff. That's a row-level security policy, not a check in the browser. Everyone's picks become readable at the same moment.
- **Tiebreak:** points, then exact scores, then correct results, then joker points. A wildcard save scores 2 but was a wrong pick, so it doesn't count as a correct result.
- **Who's on the table:** while a league is running, the standings list paid entries only, so the rank on screen is the rank that gets paid. A finished league shows everyone who entered.
- **Prizes:** each league stores its own split (`leagues.prize_pc`, one percentage per paid place) and the admin's share (`leagues.admin_pc`), all as percentages of the whole pot. The split freezes once the league's first match locks. Tied players pool the prizes for the places they cover and split them equally. Payouts round down to whole rupees, and the remainder goes on the admin row, so the payouts always add up to the pot.

## Running a league

```sql
select recalculate_scores(<league_id>);              -- safe to run any time; the sync does it anyway
select * from league_pot(<league_id>);               -- entry fee, paid, entered, pot
select * from league_payouts(<league_id>);           -- what each player is owed, ties handled
select * from standings where league_id = <league_id> order by ordering;
```

`ops/` has ready-made queries for the common jobs: a gameweek check before sending fixtures, the final results with payouts, a health check, the odds allowance, and restoring a deleted player from the pick sheets.
