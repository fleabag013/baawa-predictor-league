import { supabase } from '../lib/supabase'

/**
 * Post-match stats from ESPN, cached in Supabase.
 *
 * ESPN serves these open for public embeds, so the browser fetches directly and
 * writes the result to `match_stats`. Everyone after the first person reads the
 * cache. Every failure is silent — stats are a nicety, and a dead ESPN must
 * never break a page that also shows scores and points.
 *
 * ── The date-window fix, finally in the right place ──────────────────────────
 * ESPN's scoreboard `dates` parameter buckets events by a NON-UTC day boundary
 * (observed: US Eastern), so a match kicking off after roughly 20:00 UTC files
 * under ESPN's PREVIOUS day. The World Cup build hit this and fixed it by
 * fetching the UTC date plus the day either side and merging by event id.
 *
 * That fix was written for the 90-minute-score fallback, which does NOT apply to
 * the Premier League (no extra time, so `regularTime` and `fullTime` never
 * disagree). But the underlying quirk is about DATES, not scores — so it applies
 * in full here, where finding the right event is the whole job.
 */

const ESPN   = 'https://site.api.espn.com/apis/site/v2/sports/soccer'
const LEAGUE = 'eng.1'                 // Premier League
const KICKOFF_TOLERANCE_MS = 5 * 60 * 1000

const ymd = ms => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '')

async function espn(path, params) {
  const url = new URL(`${ESPN}/${path}`)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  const res = await fetch(url, { headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error(`ESPN ${res.status}`)
  return res.json()
}

/** Resolve a match to an ESPN event id by kickoff, searching a 3-day window. */
async function findEvent(kickoff, home, away) {
  const ms   = new Date(kickoff).getTime()
  const days = [ms - 86400000, ms, ms + 86400000].map(ymd)

  const results = await Promise.allSettled(
    days.map(d => espn(`${LEAGUE}/scoreboard`, { dates: d, limit: '50' }))
  )

  // Merge and de-duplicate by id — the same match legitimately appears on two
  // of the three days once the boundary is straddled.
  const byId = new Map()
  for (const r of results) {
    if (r.status === 'fulfilled') for (const ev of r.value.events ?? []) byId.set(ev.id, ev)
  }

  const norm = s => (s ?? '').toLowerCase().replace(/[^\w\s]/g, '').trim()
  const nh = norm(home), na = norm(away)

  let fallback = null
  for (const ev of byId.values()) {
    const evMs = new Date(ev.date).getTime()
    if (Math.abs(evMs - ms) > KICKOFF_TOLERANCE_MS) continue
    // Kickoff is precise enough on its own; names only break a tie between two
    // matches starting at the same minute, which is common on a Saturday.
    const names = (ev.competitions?.[0]?.competitors ?? [])
      .map(c => norm(c.team?.displayName ?? c.team?.name))
    if (names.some(n => n.includes(nh) || nh.includes(n)) &&
        names.some(n => n.includes(na) || na.includes(n))) return ev.id
    fallback ??= ev.id
  }
  return fallback
}

function shape(data) {
  const comps = data.header?.competitions?.[0]?.competitors ?? []
  const of = side => comps.find(c => c.homeAway === side)

  const teamStat = (side, match) => {
    const t = (data.boxscore?.teams ?? []).find(x => x.homeAway === side)
    const s = (t?.statistics ?? []).find(st => match.test((st.name ?? '').toLowerCase()))
    return s?.displayValue ?? null
  }

  return {
    home:       of('home')?.team?.displayName ?? null,
    away:       of('away')?.team?.displayName ?? null,
    possession: { home: teamStat('home', /possession/), away: teamStat('away', /possession/) },
    shots:      { home: teamStat('home', /^(totalshots|shots)$/), away: teamStat('away', /^(totalshots|shots)$/) },
    onTarget:   { home: teamStat('home', /shotsontarget/),        away: teamStat('away', /shotsontarget/) },
    scorers: (data.scoringPlays ?? []).map(p => ({
      team:   p.team?.displayName ?? null,
      player: (p.athletesInvolved?.find(a => a.role === 'scorer') ?? p.athletesInvolved?.[0])?.displayName ?? null,
      clock:  p.clock?.displayValue ?? null,
      type:   p.type?.text ?? 'Goal',
    })).filter(s => s.player),
    cards: (data.plays ?? []).filter(p => /yellow|red card/i.test(p.type?.text ?? '')).map(p => ({
      team:   p.team?.displayName ?? null,
      player: p.athletesInvolved?.[0]?.displayName ?? null,
      type:   /red/i.test(p.type?.text ?? '') ? 'red' : 'yellow',
      clock:  p.clock?.displayValue ?? null,
    })),
  }
}

/** Cache first, then ESPN. Returns null rather than throwing — always safe. */
export async function getMatchStats(match) {
  try {
    const { data: cached } = await supabase
      .from('match_stats').select('payload').eq('match_id', match.id).maybeSingle()
    if (cached?.payload) return cached.payload
  } catch { /* fall through to a live fetch */ }

  try {
    const eventId = await findEvent(match.kickoff, match.home, match.away)
    if (!eventId) return null
    const raw     = await espn(`${LEAGUE}/summary`, { event: String(eventId) })
    const payload = shape(raw)

    // Best-effort cache write. If RLS refuses (match not finished yet) we still
    // show the stats we just fetched.
    supabase.from('match_stats')
      .insert({ match_id: match.id, espn_event_id: String(eventId), payload })
      .then(() => {}, () => {})

    return payload
  } catch (err) {
    console.warn('[stats] unavailable:', err.message)
    return null
  }
}
