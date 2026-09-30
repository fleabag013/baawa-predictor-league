/**
 * Vercel serverless function — the whole cron tick.
 *
 * Fetches the Premier League fixture list from football-data.org and hands it to
 * Postgres. Everything downstream — league mapping, upsert, rescoring, pick-sheet
 * publication, league status — happens in sync_all() so the logic lives with the
 * schema instead of drifting from it.
 *
 *   cron-job.org  ->  GET /api/sync  (header: x-sync-secret)
 *
 * Point it at every 15-30 minutes. The function is idempotent; running it more
 * often costs nothing but API quota.
 *
 * ── The two ESPN questions, kept separate ───────────────────────────────────
 * The World Cup consulted ESPN for the 90-MINUTE SCORE when football-data left
 * `regularTime` null on a finished knockout, because falling back to `fullTime`
 * scored those on the after-extra-time result. The Premier League has no extra
 * time, so that branch can never be reached and is deliberately not ported.
 *
 * ESPN as a fallback source of RESULTS is a different question, and the answer
 * there is yes — see the catch block below. football-data.org is otherwise a
 * single point of failure for the one thing that makes a Saturday evening feel
 * live.
 */

import { createClient } from '@supabase/supabase-js'
import { fetchFixtures, toRows, fetchStandings } from './_fixtures.js'
import { fetchEspnResults } from './_espn.js'
import { sendAnnouncements, telegramConfigured } from './_telegram.js'
import { fetchOdds, oddsConfigured } from './_odds.js'

function requireEnv(name) {
  const v = process.env[name]
  if (!v) throw new Error(`${name} env var missing`)
  return v
}

/**
 * Safety net for the Telegram announcements.
 *
 * /api/notify normally sends these the instant they happen. But that call is
 * made by the player's browser, and a browser that is closed, offline or
 * killed mid-signup never makes it — in which case the row sits unclaimed and
 * the admin never hears about a new player. This picks those up.
 *
 * It runs on BOTH sync paths, including the one where football-data is down: a
 * signup has nothing to do with whether the fixture feed is reachable, and
 * tying the two together would mean an outage at the wrong moment swallows the
 * notification permanently.
 *
 * Never throws. A Telegram problem must not fail the sync.
 */
async function flushAnnouncements(supabase) {
  if (!telegramConfigured()) return null
  try {
    const { data, error } = await supabase.rpc('claim_announcements')
    if (error) {
      console.error('[sync] announcement claim failed:', error.message)
      return null
    }
    const result = await sendAnnouncements(data)
    if (result.sent) console.log(`[sync] announced ${result.sent} event(s) the browser missed`)
    return result
  } catch (err) {
    console.warn('[sync] announcement flush threw:', err.message)
    return null
  }
}

/**
 * Refresh the bookmaker prices, if they are due.
 *
 * Runs on both sync paths for the same reason the announcement flush does: the
 * odds feed has nothing to do with whether football-data is up, and tying them
 * together would mean an outage in one silently stops the other.
 *
 * Three things worth knowing about the stamping:
 *
 *   - odds_due() decides, not this function. The cadence is a property of the
 *     data (how close the next kickoff is), so it belongs with the data.
 *   - The clock is stamped even when nothing matched. Bookmakers only post
 *     prices a week or two out, so a successful fetch legitimately updates zero
 *     rows in August, and treating that as "not refreshed yet" would burn the
 *     whole monthly allowance in days.
 *   - It is also stamped when the API answers with an error status. A wrong key
 *     returning 401 every fifteen minutes forever is not a retry strategy.
 *     A network timeout is different — that one does retry.
 *
 * Never throws.
 */
/**
 * Stamp a refresh clock, and say so if it fails.
 *
 * These results used to be ignored. Supabase refused mark_odds_refreshed()
 * (an UPDATE with no WHERE, see 0038), the clock never moved, and every tick
 * was "due" — so the odds API was called every 15 minutes and the monthly
 * allowance went in days, with nothing in any response to say why.
 */
async function stamp(supabase, fn) {
  const { error } = await supabase.rpc(fn)
  if (error) {
    console.error(`[sync] ${fn} failed — the refresh clock did not move:`, error.message)
    return `${fn}: ${error.message}`
  }
  return null
}

async function refreshOdds(supabase) {
  // Every exit says why. This function used to return a bare `null` from three
  // different branches, so "odds have not refreshed since 21 August" came with
  // no clue as to which — a missing key, a failing precondition and an
  // unexpected throw all looked identical from the outside, and none of them
  // appeared in the response at all.
  if (!oddsConfigured()) return { skipped: 'ODDS_API_KEY not set in this environment' }
  try {
    // odds_status() rather than odds_due(), so the response can say WHY a tick
    // did not call: not due yet, or paused because the allowance is below the
    // floor (0037). "not due" and "out of credits" looked identical before.
    const { data: status, error: dueErr } = await supabase.rpc('odds_status')
    if (dueErr) {
      console.warn('[sync] odds_status failed:', dueErr.message)
      return { error: `odds_status: ${dueErr.message}` }
    }
    if (status !== 'due') return { skipped: status }

    let rows = [], remaining = null
    try {
      ;({ rows, remaining } = await fetchOdds())
    } catch (err) {
      // Every attempt counts as an attempt, a timeout included. A timed-out
      // request used to leave odds_refreshed_at alone, so the next tick 15
      // minutes later tried again — and a request that times out on our side
      // can still be charged on theirs. The likeliest way 500 credits went in September.
      await stamp(supabase, 'mark_odds_refreshed')
      if (err.remaining != null) await supabase.rpc('record_odds_credits', { p_remaining: err.remaining })
      console.warn('[sync] odds fetch failed (backing off):', err.message)
      return { error: err.message, credits_remaining: err.remaining ?? null }
    }

    if (remaining != null) await supabase.rpc('record_odds_credits', { p_remaining: remaining })
    const { data, error } = await supabase.rpc('sync_odds', { p_rows: rows })
    const stampErr = await stamp(supabase, 'mark_odds_refreshed')
    if (error) {
      console.error('[sync] sync_odds rpc failed:', error.message)
      return { error: error.message }
    }
    if (data?.unmatched > 0) {
      console.warn(`[sync] odds: ${data.unmatched} priced fixtures matched nothing — check team_aliases`)
    }
    if (remaining != null) console.log(`[sync] odds credits remaining this month: ${remaining}`)
    return { ...data, credits_remaining: remaining, ...(stampErr ? { stamp_error: stampErr } : {}) }
  } catch (err) {
    console.warn('[sync] odds refresh threw:', err.message)
    return { error: `threw: ${err.message}` }
  }
}

/**
 * Refresh the Premier League table, if it is due.
 *
 * Only ever called on the path where football-data answered for the fixtures —
 * if that feed is down, this one is down too, and asking again inside the same
 * tick would spend a rate-limit slot to learn nothing.
 *
 * Never throws. The table is decoration; a missing one must not fail a sync
 * that has already scored everybody's picks.
 */
async function refreshStandings(supabase, apiKey) {
  try {
    const { data: due, error: dueErr } = await supabase.rpc('standings_due')
    if (dueErr) {
      console.warn('[sync] standings_due failed:', dueErr.message)
      return { error: `standings_due: ${dueErr.message}` }
    }
    if (due !== true) return { skipped: 'not due' }

    const rows = await fetchStandings(apiKey)
    const { data, error } = await supabase.rpc('sync_standings', { p_rows: rows })
    await stamp(supabase, 'mark_standings_refreshed')
    if (error) {
      console.error('[sync] sync_standings rpc failed:', error.message)
      return { error: error.message }
    }
    return data
  } catch (err) {
    console.warn('[sync] standings refresh failed:', err.message)
    return { error: err.message }
  }
}

/**
 * ESPN results, applied on EVERY tick — not only when football-data.org falls
 * over.
 *
 * It used to live in the catch block, on the assumption that football-data was
 * the source of truth for results and ESPN was an emergency stand-in. That
 * assumption is wrong on the free tier: football-data explicitly delays scores
 * and schedules, and in practice it left Saturday's matches at TIMED with null
 * scores a full day later. Results only ever reached us on ticks where the
 * primary feed happened to fail outright, which is a coin toss, not a design.
 *
 * So football-data supplies the fixture list, the matchdays and the crests —
 * the things it is reliably good at — and ESPN supplies what actually
 * happened.
 *
 * Never throws: a results feed being down must not take the fixture sync,
 * the pick publication or the scoring down with it.
 */
async function applyEspnResults(supabase) {
  try {
    const rows = await fetchEspnResults()
    if (!rows.length) return { rows: 0 }
    const { data, error } = await supabase.rpc('sync_espn_scores', { p_rows: rows })
    if (error) {
      console.error('[sync] espn rpc failed:', error.message)
      return { error: error.message }
    }
    // Unmatched finished results mean a club naming variant we do not know
    // about. Add it to team_aliases; until then those scores are lost — and
    // now that ESPN is the primary results feed, "lost" means nobody gets
    // points for that match at all.
    if (data?.unmatched > 0) {
      console.warn(`[sync] espn: ${data.unmatched} results matched no fixture — check team_aliases`)
    }
    return data
  } catch (e) {
    console.warn('[sync] espn results failed:', e.message)
    return { error: e.message }
  }
}

// ── handler ───────────────────────────────────────────────────────────────────

export default async function handler(req, res) {
  const started = Date.now()

  if (req.headers['x-sync-secret'] !== process.env.SYNC_SECRET) {
    return res.status(401).json({ error: 'unauthorized' })
  }

  const supabase = createClient(
    requireEnv('SUPABASE_URL'),
    requireEnv('SUPABASE_SERVICE_ROLE_KEY'),      // server only — never ship this to the client
    { auth: { persistSession: false } }
  )

  let fixtures
  try {
    fixtures = await fetchFixtures(requireEnv('FOOTBALL_DATA_KEY'))
  } catch (err) {
    console.error('[sync] fixture fetch failed:', err.message)

    // football-data is down or rate-limited. Try ESPN for RESULTS — it cannot
    // give us fixtures (different ids entirely), but it can tell us what
    // finished, which is the part players notice within minutes.
    const espn = await applyEspnResults(supabase)

    // Either way, still run the database side: pick sheets need publishing and
    // scores need recalculating, and neither depends on any feed being up.
    const { data, error } = await supabase.rpc('sync_all', { p_matches: [] })
    if (error) {
      console.error('[sync] sync_all failed after fetch failure:', error.message)
      return res.status(502).json({ error: err.message, dbError: error.message })
    }
    const announced = await flushAnnouncements(supabase)
    const odds = await refreshOdds(supabase)

    return res.status(err.retryable ? 429 : 502).json({
      error: err.message,
      ranWithoutFeed: true,
      espn,
      announced,
      odds,
      ...data,
    })
  }

  const rows = toRows(fixtures)

  // Order matters. ESPN writes results first, then sync_all() upserts the
  // fixture list and finishes by scoring every league — so a result that
  // landed this tick is paid this tick rather than fifteen minutes later.
  // Safe only because migration 0030 stops the football-data upsert reverting
  // a finished match to 'scheduled'; before that guard, this order would have
  // undone every result ESPN had just written.
  const espn = await applyEspnResults(supabase)

  const { data, error } = await supabase.rpc('sync_all', { p_matches: rows })
  if (error) {
    console.error('[sync] sync_all failed:', error.message)
    return res.status(500).json({ error: error.message })
  }

  // unmatched_gameweek should always be zero. If it is not, a league's
  // first_gw/last_gw is wrong and some fixtures are not in any league — which
  // would silently make them unpredictable rather than throwing.
  if (data?.unmatched_gameweek > 0) {
    console.warn(`[sync] ${data.unmatched_gameweek} fixtures matched no league range`)
  }

  const announced = await flushAnnouncements(supabase)
  const odds = await refreshOdds(supabase)
  const standings = await refreshStandings(supabase, process.env.FOOTBALL_DATA_KEY)

  console.log('[sync] ok', JSON.stringify(data), `${Date.now() - started}ms`)
  return res.status(200).json({
    ok: true, ms: Date.now() - started, espn, announced, odds, standings, ...data,
  })
}
