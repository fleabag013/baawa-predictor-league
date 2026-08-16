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

const FD_BASE      = 'https://api.football-data.org/v4'
const COMPETITION  = 'PL'
const SEASON       = '2026'          // the 2026-27 season
const FD_TIMEOUT_MS = 20_000

// ── helpers ──────────────────────────────────────────────────────────────────

function requireEnv(name) {
  const v = process.env[name]
  if (!v) throw new Error(`${name} env var missing`)
  return v
}

async function fetchFixtures() {
  const ctrl  = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), FD_TIMEOUT_MS)
  try {
    const res = await fetch(
      `${FD_BASE}/competitions/${COMPETITION}/matches?season=${SEASON}`,
      {
        headers: { 'X-Auth-Token': requireEnv('FOOTBALL_DATA_KEY') },
        signal:  ctrl.signal,
      }
    )
    // 429 is the one to handle gracefully: the free tier is 10 requests/minute,
    // and a burst of retries turns a transient limit into a sustained one.
    if (res.status === 429) {
      const err = new Error('football-data.org rate limit (429)')
      err.retryable = true
      throw err
    }
    if (!res.ok) throw new Error(`football-data.org HTTP ${res.status}`)
    const body = await res.json()
    return body.matches ?? []
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Reshape a football-data.org match into what sync_matches() expects.
 *
 * The Premier League has no extra time, so `fullTime` IS the 90-minute score.
 * `regularTime` is preferred anyway when present — it costs nothing and keeps
 * the intent explicit if this ever runs against a cup competition.
 */
function toRow(m) {
  const regular = m.score?.regularTime
  const full    = m.score?.fullTime
  const useRegular = regular?.home != null && regular?.away != null

  return {
    external_id: String(m.id),
    gameweek:    m.matchday,
    home:        m.homeTeam?.shortName ?? m.homeTeam?.name ?? null,
    away:        m.awayTeam?.shortName ?? m.awayTeam?.name ?? null,
    home_logo:   m.homeTeam?.crest ?? null,
    away_logo:   m.awayTeam?.crest ?? null,
    kickoff:     m.utcDate,
    home_score:  useRegular ? regular.home : (full?.home ?? null),
    away_score:  useRegular ? regular.away : (full?.away ?? null),
    status:      m.status,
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
    fixtures = await fetchFixtures()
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

  const rows = fixtures.map(toRow).filter(r => r.gameweek && r.kickoff && r.home && r.away)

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
