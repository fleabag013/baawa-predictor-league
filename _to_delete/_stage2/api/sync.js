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
 * ── Why there is no ESPN 90-minute fallback here ────────────────────────────
 * The World Cup build consulted ESPN when football-data.org left `regularTime`
 * null on a finished KNOCKOUT match, because the naive fallback to `fullTime`
 * scored those matches on the after-extra-time result (it got two R32 matches
 * wrong). The Premier League has no extra time and no penalties, so
 * `regularTime` and `fullTime` never disagree and that branch can never be
 * reached. It is deliberately not ported.
 *
 * If ESPN is ever reintroduced as a secondary source, carry this with it:
 * ESPN's scoreboard `dates` parameter buckets events by a NON-UTC day boundary
 * (observed: US Eastern), so a match kicking off after roughly 20:00 UTC files
 * under ESPN's previous day. Fetch the UTC date plus the day either side and
 * merge, de-duplicating by event id.
 */

import { createClient } from '@supabase/supabase-js'
import { fetchFixtures, toRows } from './_fixtures.js'

function requireEnv(name) {
  const v = process.env[name]
  if (!v) throw new Error(`${name} env var missing`)
  return v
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
    // Still run the database side: pick sheets need publishing and scores need
    // recalculating on their own schedule, and neither depends on the feed being
    // reachable. A dead upstream must not mean a silent gameweek.
    const { data, error } = await supabase.rpc('sync_all', { p_matches: [] })
    if (error) {
      console.error('[sync] sync_all failed after fetch failure:', error.message)
      return res.status(502).json({ error: err.message, dbError: error.message })
    }
    return res.status(err.retryable ? 429 : 502).json({
      error: err.message,
      ranWithoutFeed: true,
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

  console.log('[sync] ok', JSON.stringify(data), `${Date.now() - started}ms`)
  return res.status(200).json({ ok: true, ms: Date.now() - started, ...data })
}
