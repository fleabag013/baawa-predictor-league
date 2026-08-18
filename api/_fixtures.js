/**
 * Shared football-data.org fetch + reshape.
 *
 * Imported by BOTH api/sync.js (the Vercel cron route) and
 * scripts/sync-local.mjs (running it by hand). Deliberately shared: a second
 * copy of this mapping is exactly how the World Cup build ended up with a
 * scoring constant living in three files that drifted apart.
 */

const FD_BASE       = 'https://api.football-data.org/v4'
const COMPETITION   = 'PL'
const SEASON        = '2026'          // the 2026-27 season
const FD_TIMEOUT_MS = 20_000

export async function fetchFixtures(apiKey) {
  if (!apiKey) throw new Error('FOOTBALL_DATA_KEY missing')

  const ctrl  = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), FD_TIMEOUT_MS)
  try {
    const res = await fetch(
      `${FD_BASE}/competitions/${COMPETITION}/matches?season=${SEASON}`,
      { headers: { 'X-Auth-Token': apiKey }, signal: ctrl.signal }
    )
    // The free tier allows 10 requests/minute. Flagging 429 separately matters
    // because retrying a rate limit turns a transient problem into a sustained one.
    if (res.status === 429) {
      const err = new Error('football-data.org rate limit (429) — wait a minute')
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
 * One fixture -> one row for sync_matches().
 *
 * The Premier League has no extra time, so `fullTime` IS the 90-minute score.
 * `regularTime` is still preferred when present: it costs nothing and keeps the
 * intent explicit if this is ever pointed at a cup competition.
 */
export function toRow(m) {
  const regular    = m.score?.regularTime
  const full       = m.score?.fullTime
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

export function toRows(fixtures) {
  return fixtures.map(toRow).filter(r => r.gameweek && r.kickoff && r.home && r.away)
}

/**
 * The league table.
 *
 * A separate endpoint from the fixtures, and worth its own call: the table
 * cannot be derived from results, because points deductions never appear in a
 * fixture list. Same key, same rate limit, same season.
 */
export async function fetchStandings(apiKey) {
  if (!apiKey) throw new Error('FOOTBALL_DATA_KEY missing')

  const ctrl  = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), FD_TIMEOUT_MS)
  try {
    const res = await fetch(
      `${FD_BASE}/competitions/${COMPETITION}/standings?season=${SEASON}`,
      { headers: { 'X-Auth-Token': apiKey }, signal: ctrl.signal }
    )
    if (res.status === 429) {
      const err = new Error('football-data.org rate limit (429) — wait a minute')
      err.retryable = true
      throw err
    }
    if (!res.ok) throw new Error(`football-data.org standings HTTP ${res.status}`)
    return toStandingsRows(await res.json())
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Standings payload -> rows for sync_standings(). Pure, so it can be tested.
 *
 * Only the TOTAL table. The same response carries HOME and AWAY tables with the
 * same shape and the same club names, and taking them all would give three
 * conflicting rows per club, the last one winning at random.
 *
 * shortName first, exactly as toRow() does for fixtures — the two feeds have to
 * agree on what a club is called or nothing joins up.
 */
export function toStandingsRows(body) {
  const total = (body?.standings ?? []).find(s => s.type === 'TOTAL')
  return (total?.table ?? []).flatMap(r => {
    const club = r.team?.shortName ?? r.team?.name ?? null
    if (!club || r.position == null) return []
    return [{
      club,
      position:      r.position,
      played:        r.playedGames ?? 0,
      won:           r.won ?? 0,
      drawn:         r.draw ?? 0,
      lost:          r.lost ?? 0,
      goals_for:     r.goalsFor ?? 0,
      goals_against: r.goalsAgainst ?? 0,
      points:        r.points ?? 0,
      crest:         r.team?.crest ?? null,
    }]
  })
}
