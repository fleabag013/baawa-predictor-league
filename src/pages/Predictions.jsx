import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import BaawaHeader from '../components/BaawaHeader'
import MatchCard from '../components/MatchCard'
import MatchStatsPanel from '../components/MatchStatsPanel'
import {
  getCurrentLeague, getLeagueMatches, getMyPredictions, getMyChips,
  savePrediction, placeChip, clearChip, getClubForm,
  isMatchLocked, isFinished, msUntilLock,
} from '../services/predictions'
import { pickActiveGameweek } from '../utils/gameweek'
import { leagueTitle } from '../utils/league'

/**
 * Score entry for one gameweek at a time.
 *
 * Structurally the World Cup page, with the round tabs replaced by gameweek tabs
 * and a second chip alongside the joker. Two behavioural notes:
 *
 *  * The 800ms debounced auto-save and the 60-minute lock are unchanged, so it
 *    feels identical. The difference is that a write inside the lock window now
 *    fails at the DATABASE, not just in the UI — so the error state is real
 *    rather than decorative.
 *
 *  * Placing a chip is a single upsert. There is no read-then-write window in
 *    which two tabs could both place a joker, which is what made the old
 *    toggleJoker racy.
 */

const SAVE_DEBOUNCE_MS = 800
const SAVED_CLEAR_MS   = 2000
const LOAD_TIMEOUT_MS  = 8000

export default function Predictions() {
  const nav = useNavigate()
  const { user, profile } = useAuth()

  const [league,      setLeague]      = useState(null)
  const [matches,     setMatches]     = useState([])
  const [predictions, setPredictions] = useState({})
  const [chips,       setChips]       = useState({})
  const [gameweek,    setGameweek]    = useState(null)
  const [status,      setStatus]      = useState({})     // matchId -> saving|saved|error
  const [loading,     setLoading]     = useState(true)
  const [loadError,   setLoadError]   = useState(false)
  const [notice,      setNotice]      = useState('')
  const [now,         setNow]         = useState(Date.now())
  const [statsFor,    setStatsFor]    = useState(null)

  // Form for both clubs on every card. One fetch for the whole page — twenty
  // rows covering the division, not one request per fixture.
  const [form, setForm] = useState({})
  useEffect(() => {
    let active = true
    getClubForm().then(f => { if (active) setForm(f) })
      .catch(err => console.warn('[predictions] form unavailable:', err.message))
    return () => { active = false }
  }, [])

  const localRef  = useRef({})
  const timersRef = useRef({})
  const tabsRef   = useRef(null)

  // ── load ───────────────────────────────────────────────────────────────────
  const load = useCallback(async () => {
    if (!user?.id) return
    setLoading(true); setLoadError(false)
    const timeout = setTimeout(() => { setLoadError(true); setLoading(false) }, LOAD_TIMEOUT_MS)
    try {
      const lg = await getCurrentLeague()
      if (!lg) { setLeague(null); return }
      const ms = await getLeagueMatches(lg.id)
      const [preds, ch] = await Promise.all([
        getMyPredictions(ms.map(m => m.id), user.id),
        getMyChips(lg.id, user.id),
      ])
      setLeague(lg); setMatches(ms); setPredictions(preds); setChips(ch)
      setGameweek(prev => prev ?? pickActiveGameweek(ms))
    } catch (err) {
      console.warn('[predictions] load failed:', err.message)
      setLoadError(true)
    } finally {
      clearTimeout(timeout)
      setLoading(false)
    }
  }, [user?.id])

  useEffect(() => { load() }, [load])

  // Refetch on tab re-focus, throttled — same as the World Cup page.
  useEffect(() => {
    let last = Date.now()
    function onFocus() {
      if (Date.now() - last > 5 * 60 * 1000) { last = Date.now(); load() }
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load])

  // Tick every minute, or every second when something is inside its final hour.
  const anyUrgent = useMemo(
    () => matches.some(m => { const d = msUntilLock(m, now); return d > 0 && d < 3600_000 }),
    [matches, now]
  )
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), anyUrgent ? 1000 : 60_000)
    return () => clearInterval(id)
  }, [anyUrgent])

  useEffect(() => () => Object.values(timersRef.current).forEach(clearTimeout), [])

  // ── save ───────────────────────────────────────────────────────────────────
  function handleScoreChange(matchId, side, value) {
    const current = localRef.current[matchId] ?? {
      home_score: predictions[matchId]?.home_score ?? '',
      away_score: predictions[matchId]?.away_score ?? '',
    }
    const next = { ...current, [side]: value }
    localRef.current[matchId] = next
    setPredictions(p => ({ ...p, [matchId]: { ...(p[matchId] ?? {}), ...next } }))

    clearTimeout(timersRef.current[matchId])
    timersRef.current[matchId] = setTimeout(() => flush(matchId), SAVE_DEBOUNCE_MS)
  }

  async function flush(matchId) {
    const draft = localRef.current[matchId]
    if (!draft) return
    const h = draft.home_score, a = draft.away_score
    if (!validScore(h) || !validScore(a)) { setStatus(s => ({ ...s, [matchId]: null })); return }

    setStatus(s => ({ ...s, [matchId]: 'saving' }))
    try {
      await savePrediction({ matchId, playerId: user.id, homeScore: h, awayScore: a })
      setStatus(s => ({ ...s, [matchId]: 'saved' }))
      setTimeout(() => setStatus(s => ({ ...s, [matchId]: null })), SAVED_CLEAR_MS)
    } catch (err) {
      setStatus(s => ({ ...s, [matchId]: 'error' }))
      setNotice(err.message)
    }
  }

  // One definition, used by flush() to decide whether to save and by
  // handleChip() to decide whether a chip may be placed. They were separate,
  // and they disagreed: handleChip looked at home_score alone.
  const validScore = v =>
    v !== '' && v !== null && Number.isInteger(Number(v)) && Number(v) >= 0

  // ── chips ──────────────────────────────────────────────────────────────────
  async function handleChip(kind, match) {
    const gw      = match.gameweek
    const current = chips[gw]?.[kind]
    const other   = chips[gw]?.[kind === 'joker' ? 'wildcard' : 'joker']

    if (isMatchLocked(match, now) || isFinished(match)) {
      setNotice('That match is locked — chips close 60 minutes before kickoff.')
      return
    }
    if (other === match.id) {
      setNotice(`Your ${kind === 'joker' ? 'wildcard' : 'joker'} is already on this match. They cannot share one.`)
      return
    }
    // Saving scores is debounced, so `predictions` holds what has been TYPED,
    // not what has been SAVED. The old guard read that optimistic state and
    // only looked at home_score — so typing a single digit in the home box and
    // tapping the joker placed the chip while flush() quietly declined to save
    // an incomplete prediction. A chip with no prediction under it scores
    // nothing and is still spent for the gameweek.
    //
    // Flush first, so a complete score that is merely still in the debounce
    // window gets saved rather than blocking the chip; then require both sides.
    // The database refuses it too — this is the half that can explain itself.
    clearTimeout(timersRef.current[match.id])
    await flush(match.id)

    const pick = localRef.current[match.id] ?? predictions[match.id]
    if (!pick || !validScore(pick.home_score) || !validScore(pick.away_score)) {
      setNotice('Enter both scores for this match, then place your chip.')
      return
    }

    setStatus(s => ({ ...s, [match.id]: 'saving' }))
    setNotice('')
    try {
      if (current === match.id) {
        await clearChip({ leagueId: league.id, playerId: user.id, gameweek: gw, kind })
      } else {
        await placeChip({ leagueId: league.id, playerId: user.id, gameweek: gw, kind, matchId: match.id })
      }
      const fresh = await getMyChips(league.id, user.id)
      setChips(fresh)
      setStatus(s => ({ ...s, [match.id]: null }))
    } catch (err) {
      setStatus(s => ({ ...s, [match.id]: 'error' }))
      setNotice(err.message)
    }
  }

  // ── derived ────────────────────────────────────────────────────────────────
  const gameweeks = useMemo(
    // Ascending: GW1 leftmost, reading left-to-right like the season does.
    () => [...new Set(matches.map(m => m.gameweek))].sort((a, b) => a - b),
    [matches]
  )
  const shown = useMemo(
    () => matches.filter(m => m.gameweek === gameweek),
    [matches, gameweek]
  )
  const upcoming = shown.filter(m => !isFinished(m)).sort((a, b) => new Date(a.kickoff) - new Date(b.kickoff))
  const ended    = shown.filter(isFinished).sort((a, b) => new Date(b.kickoff) - new Date(a.kickoff))

  const gwChips  = chips[gameweek] ?? {}

  // Matches rearranged INTO this gameweek and not yet kicked off. Fourteen days
  // is long enough that somebody could still be surprised, short enough that the
  // banner does not become permanent furniture.
  const movedIn = useMemo(() => {
    const cutoff = Date.now() - 14 * 24 * 60 * 60 * 1000
    return shown.filter(m =>
      m.moved_at && new Date(m.moved_at).getTime() > cutoff
      && new Date(m.kickoff).getTime() > Date.now())
  }, [shown])
  const jokerOn  = matches.find(m => m.id === gwChips.joker)
  const wildOn   = matches.find(m => m.id === gwChips.wildcard)

  useEffect(() => {
    tabsRef.current?.querySelector('[data-selected="true"]')
      ?.scrollIntoView({ inline: 'center', block: 'nearest' })
  }, [gameweek, gameweeks.length])

  // ── render ─────────────────────────────────────────────────────────────────
  if (loading) return <Centered><span className="spinner" /><Muted>Loading matches…</Muted></Centered>

  if (loadError) return (
    <Centered>
      <div style={{ fontSize: 32 }}>⚠️</div>
      <div style={{ fontWeight: 600 }}>Could not load predictions</div>
      <Muted>Check your connection and try again.</Muted>
      <button className="btn btn-primary" style={{ maxWidth: 200 }} onClick={load}>Retry</button>
    </Centered>
  )

  if (!league || !gameweeks.length) return (
    <div className="page fade-in"><Shell>
      <Header league={null} gameweek={null} nav={nav} />
      <EmptyCard glyph="⏳" title="No active gameweek"
        body="Predictions open when fixtures are synced for the next gameweek." />
    </Shell></div>
  )

  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingBottom: 88 }}>
      <Shell>
        <Header league={league} gameweek={gameweek} nav={nav} />

        {/* ── Rearranged fixtures ─────────────────────────────────────────
            When the league moves a game into another matchweek it arrives here
            with nobody's picks on it — everyone's were cleared, so that entrants
            of the new league are not playing against picks they never had the
            chance to make. Saying so matters: a player who picked this match a
            fortnight ago would otherwise find a blank box and assume the app
            had lost their pick. */}
        {movedIn.length > 0 && (
          <div style={{
            border: '1px solid rgba(251,146,60,0.35)', background: 'var(--ember-bg)',
            borderRadius: 12, padding: '12px 14px', marginBottom: 16,
          }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--gold)', marginBottom: 4 }}>
              {movedIn.length === 1 ? 'A fixture was moved into this gameweek' : `${movedIn.length} fixtures were moved into this gameweek`}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.6 }}>
              {movedIn.map(m => `${m.home} v ${m.away}`).join(', ')}
              {' '}— rearranged by the league. Any earlier picks and chips on
              {movedIn.length === 1 ? ' it were' : ' them were'} cleared, so everyone
              starts level. Pick {movedIn.length === 1 ? 'it' : 'them'} again below.
            </div>
          </div>
        )}

        {gameweeks.length > 1 && (
          <div ref={tabsRef} style={{ display: 'flex', gap: 6, overflowX: 'auto', scrollbarWidth: 'none', marginBottom: 20 }}>
            {gameweeks.map(gw => {
              const sel = gw === gameweek
              return (
                <button key={gw} data-selected={sel} onClick={() => setGameweek(gw)}
                  style={{
                    padding: '6px 14px', borderRadius: 20, fontSize: 12, fontWeight: 600,
                    fontFamily: 'Geist, sans-serif', whiteSpace: 'nowrap', cursor: 'pointer',
                    border: `1px solid ${sel ? 'var(--clay)' : 'var(--border)'}`,
                    background: sel ? 'var(--clay-bg)' : 'var(--card)',
                    color: sel ? 'var(--clay)' : 'var(--text-muted)',
                  }}>
                  GW {gw}
                </button>
              )
            })}
          </div>
        )}

        <ChipBanner kind="joker" match={jokerOn} locked={jokerOn && isMatchLocked(jokerOn, now)} />
        <ChipBanner kind="wildcard" match={wildOn} locked={wildOn && isMatchLocked(wildOn, now)} />

        <p style={{ fontSize: 11, textAlign: 'center', color: 'var(--text-muted)', margin: '0 0 16px' }}>
          Correct outcome · 3 pts &nbsp;|&nbsp; Exact score · 5 pts &nbsp;|&nbsp; ⚡ Joker · ×2 &nbsp;|&nbsp; 🛡 Wildcard · wrong picks score 2
        </p>

        {notice && (
          <p style={{ fontSize: 12, color: 'var(--red)', textAlign: 'center', marginBottom: 12 }}>{notice}</p>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {upcoming.map(m => (
            <MatchCard key={m.id} match={m} now={now}
              prediction={predictions[m.id]}
              chip={gwChips.joker === m.id ? 'joker' : gwChips.wildcard === m.id ? 'wildcard' : null}
              jokerUsedElsewhere={!!gwChips.joker && gwChips.joker !== m.id}
              wildcardUsedElsewhere={!!gwChips.wildcard && gwChips.wildcard !== m.id}
              saving={status[m.id]}
              onScoreChange={(side, v) => handleScoreChange(m.id, side, v)}
              onChip={kind => handleChip(kind, m)} form={form} />
          ))}

          {ended.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '24px 0 16px' }}>
              <span style={{ flex: 1, height: 1, background: 'var(--border)' }} />
              <span style={{ fontSize: 11, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--text-muted)', fontFamily: 'Geist, sans-serif' }}>Ended</span>
              <span style={{ flex: 1, height: 1, background: 'var(--border)' }} />
            </div>
          )}
          {ended.map(m => (
            <MatchCard key={m.id} match={m} now={now}
              prediction={predictions[m.id]}
              chip={gwChips.joker === m.id ? 'joker' : gwChips.wildcard === m.id ? 'wildcard' : null}
              onStatsClick={setStatsFor}
              readOnly />
          ))}
        </div>
      </Shell>

      {statsFor && <MatchStatsPanel match={statsFor} onClose={() => setStatsFor(null)} />}
    </div>
  )
}

// ── bits ─────────────────────────────────────────────────────────────────────

function Shell({ children }) {
  return <div style={{ width: '100%', maxWidth: 540, margin: '0 auto' }}>{children}</div>
}

function Header({ league, gameweek, nav }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24 }}>
      <div>
        <BaawaHeader page="predictions" />
        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
          {league ? `${leagueTitle(league.sequence, league.name)} · Gameweek ${gameweek ?? '—'}` : '—'}
        </div>
      </div>
      <button className="nav-btn" onClick={() => nav('/dashboard')}>← Dashboard</button>
    </div>
  )
}

const CHIP_META = {
  joker:    { glyph: '⚡', label: 'Joker',    idle: 'Joker available — tap ⚡ on any match',
              on: 'Doubles your points for that match. One per gameweek.',
              moved: 'Doubles your points. Tap another match to move it.' },
  wildcard: { glyph: '🛡', label: 'Wildcard', idle: 'Wildcard available — tap 🛡 on any match',
              on: 'If that pick is wrong it still scores 2. One per gameweek.',
              moved: 'Insurance on a wrong pick. Tap another match to move it.' },
}

function ChipBanner({ kind, match, locked }) {
  const meta = CHIP_META[kind]
  return (
    <div style={{
      background: 'var(--ember-bg)', border: '1px solid rgba(251,146,60,0.2)',
      borderRadius: 10, padding: '10px 16px', marginBottom: 10,
      display: 'flex', gap: 10, alignItems: 'flex-start',
    }}>
      <span style={{ fontSize: 15, lineHeight: 1.2 }}>{meta.glyph}</span>
      <div>
        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--gold)' }}>
          {match ? `${meta.label} on ${match.home} vs ${match.away}` : meta.idle}
          {locked && ' (🔒 locked)'}
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
          {locked ? 'Match is locked — this cannot be moved.' : match ? meta.moved : meta.on}
        </div>
      </div>
    </div>
  )
}

function Centered({ children }) {
  return (
    <div className="page fade-in" style={{ alignItems: 'center', justifyContent: 'center', gap: 12, padding: 60 }}>
      {children}
    </div>
  )
}
function Muted({ children }) {
  return <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>{children}</div>
}
function EmptyCard({ glyph, title, body }) {
  return (
    <div style={{ background: 'var(--card)', borderRadius: 16, border: '1px solid var(--border)', padding: '60px 24px', textAlign: 'center' }}>
      <div style={{ fontSize: 40, marginBottom: 12 }}>{glyph}</div>
      <div style={{ fontWeight: 600, marginBottom: 6 }}>{title}</div>
      <Muted>{body}</Muted>
    </div>
  )
}

/**
 * Default gameweek: the LOWEST-numbered gameweek that still has an unlocked
 * match. Before the season that is GW1; mid-season it is whatever you can still
 * play, which is what you almost always want open.
 *
 * Written against gameweek numbers rather than the earliest kickoff, and every
 * fallback goes to the EARLIEST gameweek, never the latest. The previous version
 * fell back to the latest gameweek if it could not read a single lock time, so
 * one unparseable `lock_at` silently dropped you at the end of the league —
 * exactly the symptom seen on first load.
 */
