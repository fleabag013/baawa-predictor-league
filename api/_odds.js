/**
 * Bookmaker odds — the-odds-api.com.
 *
 * Env (Vercel project settings — NO VITE_ prefix, ever):
 *   ODDS_API_KEY   from the-odds-api.com
 *
 * A VITE_ prefix would ship the key to every browser that loads the app, and
 * the free allowance is 500 credits a month — one bored player with devtools
 * open would spend it in an afternoon and the odds would silently stop for
 * everyone. Same rule as the Telegram token and the football-data key.
 *
 * ── The allowance, and why the cadence lives in the database ────────────────
 * One call costs [markets] x [regions] credits. This asks for one market (h2h)
 * from one region (uk), so one credit per call. odds_due() in Postgres decides
 * when a call is worth making; see 0021 for the reasoning. Nothing here polls
 * on its own.
 *
 * Everything below fails soft. Odds are decoration — an outage in this feed
 * must never take a fixture sync or a score down with it.
 */

const API        = 'https://api.the-odds-api.com/v4'
const SPORT      = 'soccer_epl'
const REGION     = 'uk'
const MARKET     = 'h2h'
const TIMEOUT_MS = 15_000

export function oddsConfigured() {
  return Boolean(process.env.ODDS_API_KEY)
}

/**
 * Median, not mean.
 *
 * One bookmaker posting a stale or mistaken price moves a mean noticeably when
 * only a handful of books have the market up — which is exactly the situation
 * midweek and for fixtures a fortnight out. The median ignores it.
 */
export function median(xs) {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/**
 * Feed events -> rows shaped for sync_odds(). Pure, so it can be tested without
 * a key or a network — which matters, because every mistake in here is a
 * plausible-looking number rather than a crash.
 *
 * Note what is NOT filtered: fixtures we do not have, and fixtures already
 * under way. Postgres does that, because it is the side that knows what our
 * fixture list contains and what has kicked off.
 */
export function toOddsRows(events) {
  if (!Array.isArray(events)) throw new Error('odds feed returned a non-array')

  return events.flatMap(ev => {
    const home = ev?.home_team, away = ev?.away_team
    if (!home || !away || !ev.commence_time) return []

    const H = [], D = [], A = []
    for (const bk of ev.bookmakers ?? []) {
      const mk = (bk.markets ?? []).find(m => m.key === MARKET)
      if (!mk) continue
      const price = name => mk.outcomes?.find(o => o.name === name)?.price
      const h = price(home), a = price(away), d = price('Draw')
      // A book with a partial market is a book with no usable opinion. Taking
      // two of its three prices would quietly skew the median for that pair.
      if (!(h > 1 && d > 1 && a > 1)) continue
      H.push(h); D.push(d); A.push(a)
    }
    if (!H.length) return []

    return [{
      home,
      away,
      kickoff:    ev.commence_time,
      home_price: median(H),
      draw_price: median(D),
      away_price: median(A),
      books:      H.length,
    }]
  })
}

/**
 * Credits left, from a response. Pure, for the test runner.
 *
 * The header when there is one. Failing that, an exhausted key answers with
 * OUT_OF_USAGE_CREDITS in the body, which is a known 0. Anything else is
 * unknown (null), and unknown must never be recorded as a number.
 */
export function creditsFrom(header, body) {
  if (header != null && header !== '' && Number.isFinite(Number(header))) return Number(header)
  if (typeof body === 'string' && body.includes('OUT_OF_USAGE_CREDITS')) return 0
  return null
}

/**
 * Upcoming Premier League prices, shaped for sync_odds().
 *
 * Returns [] rather than throwing when the key is unset, so the caller does not
 * have to special-case an unconfigured deployment.
 */
export async function fetchOdds() {
  if (!oddsConfigured()) return { rows: [], remaining: null }

  const url = `${API}/sports/${SPORT}/odds/`
            + `?apiKey=${encodeURIComponent(process.env.ODDS_API_KEY)}`
            + `&regions=${REGION}&markets=${MARKET}&oddsFormat=decimal`

  const ctrl  = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: ctrl.signal })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      const err = new Error(`odds HTTP ${res.status}: ${body.slice(0, 200)}`)
      // An error still says how many credits are left, and an exhausted key
      // says so in the body. Both go back to the database so the sync stops
      // asking (0037) instead of learning the same thing every tick.
      err.remaining = creditsFrom(res.headers.get('x-requests-remaining'), body)
      throw err
    }
    const rows = toOddsRows(await res.json())
    return { rows, remaining: creditsFrom(res.headers.get('x-requests-remaining'), '') }
  } finally {
    clearTimeout(timer)
  }
}
