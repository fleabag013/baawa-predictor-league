/**
 * ESPN scoreboard — the fallback source for RESULTS.
 *
 * Used only when football-data.org fails or returns nothing. ESPN serves these
 * open for public embeds, so there is no key and no account to manage.
 *
 * The ±1-day window is the World Cup fix, and it genuinely applies here: ESPN's
 * `dates` parameter buckets events by a NON-UTC day boundary (observed: US
 * Eastern), so a match kicking off after roughly 20:00 UTC files under ESPN's
 * previous day. A range query plus a day of slack either side covers it.
 */

const ESPN   = 'https://site.api.espn.com/apis/site/v2/sports/soccer'
const LEAGUE = 'eng.1'                 // Premier League
const TIMEOUT_MS = 15_000

const ymd = ms => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '')

/**
 * Finished results from the last `daysBack` days (plus a day of slack forward,
 * for the timezone boundary). Returns rows shaped for sync_espn_scores().
 */
export async function fetchEspnResults(daysBack = 4) {
  const now  = Date.now()
  const from = ymd(now - daysBack * 86400000)
  const to   = ymd(now + 86400000)

  const ctrl  = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(
      `${ESPN}/${LEAGUE}/scoreboard?dates=${from}-${to}&limit=200`,
      { headers: { Accept: 'application/json' }, signal: ctrl.signal }
    )
    if (!res.ok) throw new Error(`ESPN HTTP ${res.status}`)
    const body = await res.json()

    return (body.events ?? []).flatMap(ev => {
      const comp = ev.competitions?.[0]
      const home = comp?.competitors?.find(c => c.homeAway === 'home')
      const away = comp?.competitors?.find(c => c.homeAway === 'away')
      if (!home || !away) return []

      // Only completed matches. An in-play scoreline would be recorded as final.
      const completed = comp?.status?.type?.completed === true
      if (!completed) return []

      return [{
        home:       home.team?.displayName ?? home.team?.name ?? null,
        away:       away.team?.displayName ?? away.team?.name ?? null,
        kickoff:    ev.date,
        home_score: home.score != null ? Number(home.score) : null,
        away_score: away.score != null ? Number(away.score) : null,
        status:     'FINISHED',
      }]
    }).filter(r => r.home && r.away && r.home_score != null)
  } finally {
    clearTimeout(timer)
  }
}
