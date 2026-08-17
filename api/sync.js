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
import { fetchFixtures, toRows } from './_fixtures.js'
import { fetchEspnResults } from './_espn.js'
import { sendAnnouncements, telegramConfigured } from './_telegram.js'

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
    let espn = null
    try {
      const rows = await fetchEspnResults()
      if (rows.length) {
        const { data, error } = await supabase.rpc('sync_espn_scores', { p_rows: rows })
        if (error) console.error('[sync] espn fallback rpc failed:', error.message)
        else {
          espn = data
          // Unmatched finished results mean a club naming variant we do not
          // know about. Add it to team_aliases; until then those scores are lost.
          if (data?.unmatched > 0) {
            console.warn(`[sync] espn: ${data.unmatched} results matched no fixture — check team_aliases`)
          }
        }
      }
    } catch (e) {
      console.warn('[sync] espn fallback also failed:', e.message)
    }

    // Either way, still run the database side: pick sheets need publishing and
    // scores need recalculating, and neither depends on any feed being up.
    const { data, error } = await supabase.rpc('sync_all', { p_matches: [] })
    if (error) {
      console.error('[sync] sync_all failed after fetch failure:', error.message)
      return res.status(502).json({ error: err.message, dbError: error.message })
    }
    const announced = await flushAnnouncements(supabase)

    return res.status(err.retryable ? 429 : 502).json({
      error: err.message,
      ranWithoutFeed: true,
      espnFallback: espn,
      announced,
      ...data,
    })
  }

  const rows = toRows(fixtures)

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

  console.log('[sync] ok', JSON.stringify(data), `${Date.now() - started}ms`)
  return res.status(200).json({ ok: true, ms: Date.now() - started, announced, ...data })
}
