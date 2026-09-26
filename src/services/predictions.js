import { supabase } from '../lib/supabase'

/**
 * Data access for predictions, chips and standings.
 *
 * ── What is different from the World Cup service, and why ────────────────────
 *
 * 1. THE LOCK IS REAL. `isMatchLocked` here is for the UI only — to grey out an
 *    input and run a countdown. The actual rule lives in an RLS policy against
 *    `matches.lock_at`, so a late write is refused by the database. In the World
 *    Cup build the 60-minute lock was enforced *only* in React, which meant a
 *    devtools console or a stale tab could still write.
 *
 * 2. MOVING A CHIP IS ONE STATEMENT. `toggleJoker` used to read
 *    `jokers/${userId}_${slot}`, decide, then write — a read-then-write race
 *    with no transaction, so two tabs could both win. Here it is an upsert onto
 *    a unique constraint: the move either happens or it does not.
 *
 * 3. NOTHING IS DENORMALISED. There is no `isJoker` flag on a prediction to
 *    drift out of step with the chips table; scoring reads chips directly.
 *
 * 4. THERE ARE NO SLOTS. Chips are keyed by an integer gameweek, so the
 *    '3RD' vs 'Final' normalisation that broke four screens has no analogue.
 */

// ── errors ───────────────────────────────────────────────────────────────────

const LOCKED_MSG    = 'That match is locked — picks close 60 minutes before kickoff.'
const MISCONFIG_MSG = 'Something is misconfigured on our side — tell the admin, not your fault.'
const UNPAID_MSG    = 'You are not marked paid yet, so your picks cannot be saved. '
                    + 'Ask the admin to tick you off, then try again.'

/**
 * Turn a Postgres error into something a player can act on.
 *
 * SQLSTATE 42501 is the awkward one: THREE different situations arrive under it,
 * and telling a player the wrong one wastes their evening.
 *
 *   "permission denied for table ..."             a GRANT is wrong. Nothing the
 *                                                 player did, nothing they can fix.
 *   "new row violates row-level security policy"  either the pick is too late,
 *                                                 OR they are not marked paid.
 *
 * The first is separated by its message text. The last two are genuinely
 * indistinguishable from the error alone — see friendlyWrite().
 */
function friendly(error, fallback) {
  if (!error) return null
  const msg  = error.message ?? ''
  const code = error.code

  if (/permission denied/i.test(msg)) {
    console.error('[predictions] grant problem, not a player error:', msg)
    return new Error(MISCONFIG_MSG)
  }
  if (/row-level security/i.test(msg) || code === '42501') {
    return new Error(LOCKED_MSG)
  }
  return otherViolations(error, fallback)
}

/** Constraint violations that are not about permission at all. */
function otherViolations(error, fallback) {
  const msg  = error.message ?? ''
  const code = error.code

  // The (league, player, gameweek, match) unique index: joker and wildcard
  // cannot sit on the same match.
  if (code === '23505' && /gameweek_match/i.test(msg)) {
    return new Error('Your joker and wildcard cannot be on the same match.')
  }
  if (code === '23505') return new Error('That has already been placed.')
  // 0032's chip_requires_prediction trigger raises with errcode
  // check_violation and a message already written for a player to read, so it
  // is passed through rather than replaced by a fallback.
  if (code === '23514' && /score prediction/i.test(msg)) return new Error(msg)
  // Composite FK: the chip does not belong to that gameweek.
  if (code === '23503') return new Error('That match is not in this gameweek.')
  return new Error(fallback ?? msg ?? 'Something went wrong.')
}

/**
 * friendly(), for the two WRITES the payment gate can refuse.
 *
 * Since migration 0011 an unpaid entry cannot save a prediction or place a chip,
 * and Postgres reports that with exactly the same SQLSTATE and message as a pick
 * submitted after the lock. One code, two unrelated causes.
 *
 * That ambiguity had a real victim: admins bypass the route gate deliberately —
 * otherwise an admin who had not been ticked paid could never reach the panel to
 * tick themselves — so an unpaid admin reaches the pick screen, gets refused by
 * RLS, and was told "that match is locked" about a match five days away.
 *
 * Postgres will not say which policy refused, so we ask the other question
 * outright. One extra round trip, and only ever on a failure.
 */
async function friendlyWrite(error, fallback) {
  if (!error) return null
  const msg  = error.message ?? ''
  const code = error.code

  if (/permission denied/i.test(msg)) {
    console.error('[predictions] grant problem, not a player error:', msg)
    return new Error(MISCONFIG_MSG)
  }

  if (/row-level security/i.test(msg) || code === '42501') {
    try {
      const { data } = await supabase.rpc('has_paid_entry')
      if (data !== true) return new Error(UNPAID_MSG)
    } catch {
      // Cannot tell. Fall through to the lock message: it is the likelier of the
      // two, and it is the one a paid player needs to read.
    }
    return new Error(LOCKED_MSG)
  }

  return otherViolations(error, fallback)
}

// ── leagues ──────────────────────────────────────────────────────────────────

/**
 * Is nobody signed in?
 *
 * getSession() reads the stored session — no network call — so asking this on
 * every read costs nothing. It decides which table to query: a signed-out
 * visitor is sent to the public_* views, which carry the same rows minus the
 * columns that belong to the people in the league.
 */
async function isGuest() {
  const { data } = await supabase.auth.getSession()
  return !data?.session
}

export async function getLeagues() {
  const guest = await isGuest()
  const { data, error } = await supabase
    .from(guest ? 'public_leagues' : 'leagues')
    .select('id, slug, name, sequence, first_gw, last_gw, status, starts_at, ends_at, entry_fee')
    .order('sequence')
  if (error) throw friendly(error, 'Could not load leagues.')
  return data ?? []
}

/**
 * The league to show: the active one, else the next one due, else the most
 * recent.
 *
 * Exported because three screens had each reimplemented this and none of them
 * agreed. The leaderboard filtered to active-or-complete, so a league that was
 * merely 'open' vanished from it entirely and the page fell back to last
 * season. The admin panel looked for 'active' and then gave up to leagues[0],
 * which is league ONE — so it opened on a finished season every time. Both
 * were right about the active case and wrong about everything else.
 *
 * `current_league_id()` in the database is the same rule. If one changes,
 * change both.
 */
export function pickCurrentLeague(leagues) {
  return leagues.find(l => l.status === 'active')
      ?? leagues.find(l => l.status === 'open' || l.status === 'upcoming')
      ?? leagues[leagues.length - 1]
      ?? null
}

export async function getCurrentLeague() {
  return pickCurrentLeague(await getLeagues())
}

/**
 * The prize split, from the table that actually decides the payouts.
 *
 * Both the leaderboard and the rules page used to hardcode these percentages,
 * and the leaderboard derived its rupee figures from its own copy. So changing
 * the admin cut moved the money and left the screens quoting the old numbers —
 * showing a third-place prize that did not match what league_payouts() would
 * pay. One source, or the screens will drift from the bank again.
 */
export async function getPrizeSplit() {
  const { data, error } = await supabase
    .from('prize_split')
    .select('admin_pc, first_pc, second_pc, third_pc')
    .maybeSingle()
  if (error) throw friendly(error, 'Could not load the prize split.')
  return data ?? null
}

/**
 * Every club in the competition, for the picker.
 *
 * Derived server-side from the fixture list, so this is never a hardcoded list
 * of twenty — a promoted side appears the moment its first fixture syncs.
 */
export async function getClubs() {
  const { data, error } = await supabase
    .from('clubs').select('name, crest, backdrop, backdrop_credit').order('name')
  if (error) throw friendly(error, 'Could not load the club list.')
  return data ?? []
}

/**
 * MY entries. The player_id filter is load-bearing, not an optimisation.
 *
 * The `entries_read` policy is `using (true)` on purpose — the leaderboard needs
 * to show who has paid. So an unfiltered select returns EVERYBODY's entries, and
 * this function used to do exactly that. Callers then did
 * `entries.find(e => e.league_id === id)?.paid`, which picked whichever row the
 * planner happened to return first — in practice the admin's, which is paid. The
 * effect was that every unpaid player was told "You're paid up" on the payment
 * screen and never saw a UPI ID, while the gate correctly kept bouncing them
 * back to it. A closed loop, out of a missing WHERE clause.
 *
 * Anything that needs to know whether the CURRENT player has paid should prefer
 * `hasPaid` from AuthContext, which calls has_paid_entry() — a SECURITY DEFINER
 * function scoped to auth.uid() that cannot be pointed at the wrong row.
 */
export async function getMyEntries() {
  const { data: auth } = await supabase.auth.getUser()
  const uid = auth?.user?.id
  if (!uid) return []
  const { data, error } = await supabase
    .from('league_entries')
    .select('league_id, player_id, paid, joined_at')
    .eq('player_id', uid)
  if (error) throw friendly(error, 'Could not load your entries.')
  return data ?? []
}

export async function joinLeague(leagueId, playerId) {
  const { error } = await supabase
    .from('league_entries')
    .insert({ league_id: leagueId, player_id: playerId })
  if (error) {
    if (error.code === '23505') return          // already joined — not an error
    throw friendly(error, 'Could not join that league. Entries may have closed.')
  }
}

// ── matches ──────────────────────────────────────────────────────────────────

/** Every match in a league, with my pick and my chip on it. */
export async function getLeagueMatches(leagueId) {
  const { data, error } = await supabase
    .from('matches')
    .select('id, external_id, gameweek, gameweek_pinned, moved_at, moved_from, home, away, home_logo, away_logo, kickoff, lock_at, home_score, away_score, status, odds_home, odds_draw, odds_away, odds_books, odds_updated_at')
    .eq('league_id', leagueId)
    .order('kickoff')
  if (error) throw friendly(error, 'Could not load fixtures.')
  return data ?? []
}

/**
 * My predictions across a league.
 * RLS lets me read my own always, and other players' only after lock — so this
 * same query is what powers the "everyone's picks" reveal, with no second
 * endpoint and no way to leak an unlocked pick.
 */
export async function getMyPredictions(matchIds, playerId) {
  if (!matchIds?.length) return {}
  const { data, error } = await supabase
    .from('predictions')
    .select('match_id, home_score, away_score, points')
    .eq('player_id', playerId)
    .in('match_id', matchIds)
  if (error) throw friendly(error, 'Could not load your picks.')
  return Object.fromEntries((data ?? []).map(p => [p.match_id, p]))
}

/** Everyone's picks on matches that have locked. Returns {} for unlocked ones. */
export async function getRevealedPicks(matchIds) {
  if (!matchIds?.length) return {}
  const { data, error } = await supabase
    .from('match_picks')
    .select('match_id, username, home_score, away_score, chip, points')
    .in('match_id', matchIds)
  if (error) throw friendly(error, 'Could not load picks.')
  const byMatch = {}
  for (const row of data ?? []) (byMatch[row.match_id] ??= []).push(row)
  return byMatch
}

export async function getMyChips(leagueId, playerId) {
  const { data, error } = await supabase
    .from('chips')
    .select('id, gameweek, kind, match_id')
    .eq('league_id', leagueId)
    .eq('player_id', playerId)
  if (error) throw friendly(error, 'Could not load your chips.')
  // { [gameweek]: { joker: matchId, wildcard: matchId } }
  const byGw = {}
  for (const c of data ?? []) {
    ;(byGw[c.gameweek] ??= {})[c.kind] = c.match_id
  }
  return byGw
}

// ── writes ───────────────────────────────────────────────────────────────────

export async function savePrediction({ matchId, playerId, homeScore, awayScore }) {
  const h = Number(homeScore)
  const a = Number(awayScore)
  if (!Number.isInteger(h) || !Number.isInteger(a) || h < 0 || a < 0 || h > 99 || a > 99) {
    throw new Error('Enter a score between 0 and 99 for both teams.')
  }
  const { error } = await supabase
    .from('predictions')
    .upsert(
      { match_id: matchId, player_id: playerId, home_score: h, away_score: a },
      { onConflict: 'match_id,player_id' }
    )
  if (error) throw await friendlyWrite(error, 'Could not save your pick.')
}

/**
 * Place or move a chip. One upsert — the unique constraint on
 * (league_id, player_id, gameweek, kind) means placing it somewhere new moves it
 * off the old match atomically, with no read-then-write window.
 */
export async function placeChip({ leagueId, playerId, gameweek, kind, matchId }) {
  const { error } = await supabase
    .from('chips')
    .upsert(
      { league_id: leagueId, player_id: playerId, gameweek, kind, match_id: matchId },
      { onConflict: 'league_id,player_id,gameweek,kind' }
    )
  if (error) throw await friendlyWrite(error, `Could not place your ${kind}.`)
}

export async function clearChip({ leagueId, playerId, gameweek, kind }) {
  const { error } = await supabase
    .from('chips')
    .delete()
    .match({ league_id: leagueId, player_id: playerId, gameweek, kind })
  if (error) throw friendly(error, `Could not remove your ${kind}.`)
}

// ── standings ────────────────────────────────────────────────────────────────

/**
 * Server-computed. The World Cup recomputed standings in the browser and cached
 * the result back into `cache/leaderboard` from the client — so the leaderboard
 * was only as correct as whoever loaded it last.
 */
export async function getStandings(leagueId) {
  const guest = await isGuest()
  // A guest gets neither full_name nor player_id: one is somebody's legal name,
  // the other is the deep link to their profile. Asking for them here would
  // fail anyway — they do not exist on the guest view — but the column list is
  // where the decision is legible.
  const columns = guest
    ? 'username, club, club_crest, points, exact_scores, correct_outcomes, joker_points, wildcard_saves, picks_made, rank, ordering'
    : 'player_id, username, full_name, club, club_crest, points, exact_scores, correct_outcomes, joker_points, wildcard_saves, picks_made, rank, ordering'
  const { data, error } = await supabase
    .from(guest ? 'public_standings' : 'standings')
    .select(columns)
    .eq('league_id', leagueId)
    .order('ordering')
  if (error) throw friendly(error, 'Could not load the leaderboard.')
  return data ?? []
}

export async function getPlayerHistory(playerId) {
  const { data, error } = await supabase
    .from('player_history')
    .select('league_id, slug, league_name, sequence, points, rank, exact_scores, correct_outcomes, ends_at')
    .eq('player_id', playerId)
    .order('sequence')
  if (error) throw friendly(error, 'Could not load history.')
  return data ?? []
}

/**
 * Which leagues a player has played picks in — the tab strip on their profile.
 *
 * Asked for separately from the picks themselves so opening a profile does not
 * drag a season's worth of rows across the wire before it can draw a tab.
 */
export async function getPickLeagues(playerId) {
  const { data, error } = await supabase.rpc('player_pick_leagues', { p_player_id: playerId })
  if (error) throw friendly(error, 'Could not load their leagues.')
  return data ?? []
}

/**
 * One league's worth of played picks, oldest first.
 *
 * Only picks on matches that have locked come back, and for anyone but you that
 * is enforced in the database, not here — see player_picks in 0022. A filter
 * written in this file would be one refactor away from being dropped.
 */
export async function getPlayerPicks(playerId, leagueId) {
  const { data, error } = await supabase
    .from('player_picks')
    .select('match_id, gameweek, kickoff, home, away, home_logo, away_logo, '
          + 'home_score, away_score, status, pick_home, pick_away, points, chip')
    .eq('player_id', playerId)
    .eq('league_id', leagueId)
    .order('gameweek')
    .order('kickoff')
  if (error) throw friendly(error, 'Could not load their picks.')
  return data ?? []
}

// ── the real Premier League ──────────────────────────────────────────────────

/**
 * The actual league table. Not to be confused with getStandings(), which is the
 * predictor league's own leaderboard — these two words mean different things in
 * this app and always will.
 */
export async function getLeagueTable() {
  const { data, error } = await supabase
    .from('pl_standings')
    .select('club, position, played, won, drawn, lost, goals_for, goals_against, '
          + 'goal_difference, points, crest, updated_at')
    .order('position')
  if (error) throw friendly(error, 'Could not load the league table.')
  return data ?? []
}

/** Last five results per club, most recent character first. */
export async function getClubForm() {
  const { data, error } = await supabase.from('club_form').select('club, form, games')
  if (error) throw friendly(error, 'Could not load form.')
  return Object.fromEntries((data ?? []).map(r => [r.club, r.form]))
}

/**
 * Everything the dashboard needs about the club a player supports: where they
 * are in the table, what they last did, and who is next.
 *
 * Three small reads rather than one clever join. The three answers come from
 * two different feeds on two different refresh clocks, and any one of them can
 * legitimately be missing — no table yet in August, no last result on the
 * opening weekend, no next fixture in May. A join would turn any one of those
 * into no card at all.
 */
export async function getClubSnapshot(club) {
  if (!club) return null
  const nowIso = new Date().toISOString()

  const [table, last, next] = await Promise.all([
    supabase.from('pl_standings')
      .select('position, played, won, drawn, lost, points, goal_difference, crest')
      .eq('club', club).maybeSingle(),
    supabase.from('matches')
      .select('home, away, home_logo, away_logo, home_score, away_score, kickoff')
      .or(`home.eq.${club},away.eq.${club}`)
      .eq('status', 'finished')
      .order('kickoff', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('matches')
      .select('home, away, home_logo, away_logo, kickoff, gameweek')
      .or(`home.eq.${club},away.eq.${club}`)
      .gt('kickoff', nowIso)
      .order('kickoff', { ascending: true }).limit(1).maybeSingle(),
  ])

  return {
    table: table.data ?? null,
    last:  last.data  ?? null,
    next:  next.data  ?? null,
  }
}

/**
 * The prize pool, from the database.
 *
 * The leaderboard used to work this out itself — entry fee times the number of
 * rows it was displaying — but standings lists everyone who has JOINED, while
 * league_payouts() only ever counted those who have PAID. The headline figure
 * was therefore larger than the money that exists, by one entry fee per unpaid
 * player. Same class of mistake as restating the prize percentages: a number
 * the database owns, recomputed in the client.
 */
/**
 * The final money for a completed league.
 *
 * Straight from league_payouts(), which is the same function that decides what
 * is actually owed — so what a player reads on the leaderboard cannot drift
 * from what the admin pays out. Tied ranks pool their prize positions and split
 * equally; the leftover rupees appear on an '(admin + rounding)' row.
 *
 * Execute is revoked from anon, so a signed-out visitor never sees this. That
 * is deliberate: the standings are public, the money is between the players.
 */
export async function getPayouts(leagueId) {
  const { data, error } = await supabase.rpc('league_payouts', { p_league_id: leagueId })
  if (error) throw friendly(error, 'Could not load the payouts.')
  return data ?? []
}

export async function getLeaguePot(leagueId) {
  const { data, error } = await supabase.rpc('league_pot', { p_league_id: leagueId })
  if (error) throw friendly(error, 'Could not work out the prize pool.')
  return data?.[0] ?? { entry_fee: 0, paid: 0, entered: 0, pot: 0 }
}

/**
 * Upset of the gameweek — the finished match whose actual result the market
 * rated least likely, and who called it.
 *
 * Newest completed gameweek first. A gameweek still in progress comes back too,
 * flagged incomplete, so the card can say "so far" rather than crowning a
 * winner at half past five on a Saturday.
 */
export async function getUpsets(leagueId) {
  const { data, error } = await supabase
    .from('gameweek_upsets')
    .select('gameweek, match_id, home, away, home_logo, away_logo, home_score, '
          + 'away_score, outcome, chance_pc, callers, exact_callers, gameweek_complete')
    .eq('league_id', leagueId)
    .order('gameweek', { ascending: false })
  if (error) throw friendly(error, 'Could not load the upsets.')
  return data ?? []
}

// ── time helpers ─────────────────────────────────────────────────────────────

export const LOCK_MINUTES = 60

/** Cosmetic only — the database enforces the real thing. */
export function isMatchLocked(match, now = Date.now()) {
  return new Date(match.lock_at).getTime() <= now
}

export function msUntilLock(match, now = Date.now()) {
  return new Date(match.lock_at).getTime() - now
}

export function isFinished(match) {
  return match.status === 'finished'
}

/** "2d 3h" / "3h 12m" / "4m 09s" — seconds only inside the final hour. */
export function formatCountdown(ms) {
  if (ms <= 0) return null
  const s = Math.floor(ms / 1000)
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m ${String(sec).padStart(2, '0')}s`
}

/** What a single pick is worth, given the chip on it. Mirrors recalculate_scores()
 *  exactly — used for tooltips and the "what could this be worth" hint. Never for
 *  storing anything: points come from the database. */
export function potentialPoints(chip) {
  if (chip === 'joker')    return { outcome: 6, exact: 10, wrong: 0 }
  if (chip === 'wildcard') return { outcome: 3, exact: 5,  wrong: 2 }
  return { outcome: 3, exact: 5, wrong: 0 }
}

/**
 * A player's gameweek-by-gameweek breakdown for one league: what they picked,
 * what happened, what it scored, and which chip was on it.
 *
 * Uses `match_picks`, which is guarded by `lock_at <= now()`, so this can never
 * expose an unlocked pick even when you are looking at somebody else's profile.
 * Your own unlocked picks come from `predictions` separately.
 */
export async function getPlayerBreakdown(leagueId, username) {
  const { data, error } = await supabase
    .from('match_picks')
    .select('match_id, gameweek, home, away, kickoff, username, home_score, away_score, chip, points')
    .eq('league_id', leagueId)
    .eq('username', username)
    .order('kickoff')
  if (error) throw friendly(error, 'Could not load the breakdown.')

  const byGw = {}
  for (const row of data ?? []) (byGw[row.gameweek] ??= []).push(row)
  return byGw
}

/** Final results of a match, for showing alongside a pick. */
export async function getMatchResults(matchIds) {
  if (!matchIds?.length) return {}
  const { data, error } = await supabase
    .from('matches')
    .select('id, home_score, away_score, status')
    .in('id', matchIds)
  if (error) throw friendly(error, 'Could not load results.')
  return Object.fromEntries((data ?? []).map(m => [m.id, m]))
}

/** How many picks you still owe, per gameweek. Counts only. */
export async function getMyPickStatus(leagueId) {
  const { data, error } = await supabase
    .from('pick_status')
    .select('gameweek, matches, picks_made, picks_left')
    .eq('league_id', leagueId)
    .order('gameweek')
  if (error) throw friendly(error, 'Could not load your pick status.')
  return data ?? []
}
