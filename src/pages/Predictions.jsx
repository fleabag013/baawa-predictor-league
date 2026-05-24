import { useState, useEffect, useRef, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import {
  subscribeToMatches,
  getActiveMatchday,
  groupByMatchday,
  MATCHDAY_LABELS,
  isLive,
  isFinished,
  statusLabel,
} from '../services/matches'
import {
  submitPrediction,
  toggleJoker,
  getPredictionsByUser,
  getJokersByUser,
  isMatchLocked,
  msToKickoff,
  STAGE_POINTS,
} from '../services/predictions'

// ── Countdown helper ───────────────────────────────────────────────────────────

function formatCountdown(ms) {
  if (ms <= 0) return null
  const totalSec = Math.floor(ms / 1000)
  const days  = Math.floor(totalSec / 86400)
  const hrs   = Math.floor((totalSec % 86400) / 3600)
  const mins  = Math.floor((totalSec % 3600) / 60)
  const secs  = totalSec % 60
  const urgent = ms < 60 * 60 * 1000 // < 1 hour

  let text
  if (days > 0)      text = `${days} day${days !== 1 ? 's' : ''} ${hrs} hr${hrs !== 1 ? 's' : ''}`
  else if (hrs > 0)  text = `${hrs}h ${mins}m`
  else               text = `${mins}m ${secs}s`

  return { text, urgent }
}

// ── Single prediction card ─────────────────────────────────────────────────────

function PredictionCard({
  match, prediction, joker, jokerInRound,
  onScoreChange, onJokerToggle, saving,
}) {
  const locked   = isMatchLocked(match.kickoff)
  const live     = isLive(match.status)
  const finished = isFinished(match.status)

  const homeVal = prediction?.homeScore ?? ''
  const awayVal = prediction?.awayScore ?? ''

  // Local input state (controlled by parent via saving/saved cycles)
  const [localHome, setLocalHome] = useState(String(homeVal === '' ? '' : homeVal))
  const [localAway, setLocalAway] = useState(String(awayVal === '' ? '' : awayVal))

  // Keep local state in sync when parent reloads predictions
  useEffect(() => {
    setLocalHome(homeVal === '' || homeVal === null || homeVal === undefined
      ? '' : String(homeVal))
    setLocalAway(awayVal === '' || awayVal === null || awayVal === undefined
      ? '' : String(awayVal))
  }, [homeVal, awayVal])

  const hasJokerHere   = joker?.matchId === match.id
  const roundJokerUsed = jokerInRound && !hasJokerHere
  const basePts        = STAGE_POINTS[match.matchday] ?? 3

  // Points display for finished matches
  const pts = prediction?.points
  let ptsColor  = 'var(--text-muted)'
  let ptsLabel  = '0 pts'
  if (pts !== null && pts !== undefined) {
    ptsLabel = `+${pts} pt${pts !== 1 ? 's' : ''}`
    ptsColor = pts > 0 ? 'var(--accent)' : 'var(--text-muted)'
  }

  // Saving indicator
  const savingState = saving
  const savingEl = savingState === 'saving'
    ? <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Saving…</span>
    : savingState === 'saved'
    ? <span style={{ fontSize: 11, color: 'var(--accent)' }}>✓ Saved</span>
    : savingState === 'error'
    ? <span style={{ fontSize: 11, color: 'var(--red)' }}>⚠ Error saving</span>
    : null

  return (
    <div style={{
      background:    'var(--card)',
      border:        `1px solid ${live ? 'rgba(196,122,58,0.4)' : locked ? 'var(--border)' : 'rgba(196,122,58,0.2)'}`,
      borderRadius:  12,
      padding:       '16px 18px',
      display:       'flex',
      flexDirection: 'column',
      gap:           12,
      position:      'relative',
      opacity:       finished && pts === null ? 0.7 : 1,
      transition:    'border-color 0.2s',
    }}>

      {/* Lock / Live badge */}
      <div style={{ position: 'absolute', top: 10, right: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
        {live && (
          <>
            <div style={{
              width: 7, height: 7, borderRadius: '50%',
              background: 'var(--accent)', boxShadow: '0 0 6px var(--accent)',
              animation: 'pulse 1.2s ease-in-out infinite',
            }} />
            <span style={{ fontSize: 11, color: 'var(--accent)', fontWeight: 700, letterSpacing: '0.06em' }}>
              LIVE
            </span>
          </>
        )}
        {locked && !live && !finished && (
          <span style={{ fontSize: 11, color: 'var(--text-muted)', letterSpacing: '0.04em' }}>🔒 Locked</span>
        )}
        {finished && pts !== null && pts !== undefined && (
          <span style={{
            fontFamily: 'var(--font-mono)',
            fontSize: 11, fontWeight: 700, padding: '2px 8px',
            background: pts > 0 ? 'rgba(196,122,58,0.12)' : 'rgba(122,139,160,0.1)',
            color: ptsColor,
            border: `1px solid ${pts > 0 ? 'rgba(196,122,58,0.3)' : 'var(--border)'}`,
            borderRadius: 20,
          }}>
            {ptsLabel}
          </span>
        )}
        {hasJokerHere && (
          <span style={{
            fontSize: 11, fontWeight: 700, padding: '2px 8px',
            background: 'rgba(212,147,74,0.12)', color: 'var(--gold)',
            border: '1px solid rgba(212,147,74,0.3)', borderRadius: 20,
          }}>
            ⚡ Joker
          </span>
        )}
      </div>

      {/* Group label */}
      {match.group && (
        <p style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
          {match.group}
        </p>
      )}

      {/* Teams + inputs row */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>

        {/* Home */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 5 }}>
          <img src={match.homeLogo} alt={match.home}
            style={{ width: 32, height: 32, objectFit: 'contain' }}
            onError={e => { e.target.style.display = 'none' }}
          />
          <span style={{ fontSize: 12, fontWeight: 600, lineHeight: 1.3 }}>{match.home}</span>
        </div>

        {/* Score / inputs */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, minWidth: 90 }}>
          {finished ? (
            <>
              {/* Actual score */}
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 24, color: 'var(--text)', letterSpacing: '0.04em', lineHeight: 1 }}>
                {match.homeScore} – {match.awayScore}
              </div>
              {/* User's prediction */}
              {(homeVal !== '' && awayVal !== '') && (
                <div style={{ fontSize: 11, color: 'var(--text-muted)', textAlign: 'center' }}>
                  Your pick: <span style={{ fontWeight: 600 }}>{homeVal} – {awayVal}</span>
                </div>
              )}
              {(homeVal === '' || awayVal === '') && (
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>No prediction</div>
              )}
            </>
          ) : locked ? (
            <>
              {/* Show user's locked-in prediction */}
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 24, color: 'var(--accent)', letterSpacing: '0.04em', lineHeight: 1 }}>
                {homeVal !== '' && awayVal !== '' ? `${homeVal} – ${awayVal}` : '? – ?'}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {live ? statusLabel(match.status) : 'Your prediction'}
              </div>
            </>
          ) : (
            /* Editable score inputs */
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="number" min="0" max="99" step="1"
                value={localHome}
                placeholder="–"
                onChange={e => {
                  const v = e.target.value
                  setLocalHome(v)
                  onScoreChange('home', v)
                }}
                style={{
                  width: 46, height: 46, borderRadius: 8,
                  background: 'var(--card)', border: '1px solid var(--border)',
                  color: 'var(--accent)', fontFamily: 'var(--font-mono)',
                  fontSize: 22, textAlign: 'center', outline: 'none',
                  MozAppearance: 'textfield',
                }}
              />
              <span style={{ color: 'var(--text-muted)', fontSize: 18, fontFamily: 'var(--font-mono)' }}>–</span>
              <input
                type="number" min="0" max="99" step="1"
                value={localAway}
                placeholder="–"
                onChange={e => {
                  const v = e.target.value
                  setLocalAway(v)
                  onScoreChange('away', v)
                }}
                style={{
                  width: 46, height: 46, borderRadius: 8,
                  background: 'var(--card)', border: '1px solid var(--border)',
                  color: 'var(--accent)', fontFamily: 'var(--font-mono)',
                  fontSize: 22, textAlign: 'center', outline: 'none',
                  MozAppearance: 'textfield',
                }}
              />
            </div>
          )}
        </div>

        {/* Away */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 5 }}>
          <img src={match.awayLogo} alt={match.away}
            style={{ width: 32, height: 32, objectFit: 'contain' }}
            onError={e => { e.target.style.display = 'none' }}
          />
          <span style={{ fontSize: 12, fontWeight: 600, lineHeight: 1.3, textAlign: 'right' }}>{match.away}</span>
        </div>
      </div>

      {/* Bottom row: joker + save indicator */}
      {!finished && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          {/* Joker button */}
          <button
            onClick={() => !locked && !roundJokerUsed && onJokerToggle()}
            disabled={locked || roundJokerUsed}
            title={
              roundJokerUsed  ? `Joker already placed this round`
              : locked        ? 'Match is locked'
              : hasJokerHere  ? 'Remove joker'
              :                 `Play your joker (×2 points, ${basePts * 2}+ pts)`
            }
            style={{
              display: 'flex', alignItems: 'center', gap: 5,
              padding: '5px 12px', borderRadius: 20,
              border: hasJokerHere ? '1px solid rgba(212,147,74,0.3)' : '1px solid transparent',
              background: hasJokerHere
                ? 'rgba(212,147,74,0.15)' : 'rgba(122,139,160,0.1)',
              color: hasJokerHere
                ? 'var(--gold)' : (locked || roundJokerUsed)
                ? 'var(--border)' : 'var(--text-muted)',
              fontSize: 12, fontWeight: 600, cursor: locked || roundJokerUsed ? 'not-allowed' : 'pointer',
              transition: 'all 0.18s',
            }}
          >
            <span>⚡</span>
            <span>{hasJokerHere ? 'Joker on' : roundJokerUsed ? 'Move Joker' : 'Joker'}</span>
          </button>

          {/* Save indicator */}
          <div>{savingEl}</div>
        </div>
      )}

      {/* Venue */}
      {match.venue && (
        <p style={{ fontSize: 11, color: 'var(--text-muted)', textAlign: 'center' }}>
          📍 {match.venue}
        </p>
      )}
    </div>
  )
}

// ── Main page ──────────────────────────────────────────────────────────────────

export default function Predictions() {
  const nav      = useNavigate()
  const { user } = useAuth()

  const [allMatches,   setAllMatches]   = useState([])
  const [predictions,  setPredictions]  = useState({}) // { [matchId]: predDoc }
  const [jokers,       setJokers]       = useState({}) // { [round]: jokerDoc }
  const [saving,       setSaving]       = useState({}) // { [matchId]: state }
  const [loading,      setLoading]      = useState(true)
  const [jokerLoading, setJokerLoading] = useState({}) // { [matchId]: bool }
  const [now,          setNow]          = useState(Date.now())

  // Ref-based local scores for stale-free debounce callbacks
  const localRef   = useRef({}) // { [matchId]: { home, away } }
  const debounceRef = useRef({})

  // ── Tick every second for countdown ───────────────────────────────────────
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  // ── Subscribe to all matches ───────────────────────────────────────────────
  useEffect(() => {
    const unsub = subscribeToMatches(data => {
      setAllMatches(data)
      setLoading(false)
    })
    return unsub
  }, [])

  // ── Load user's predictions + jokers ──────────────────────────────────────
  const loadUserData = useCallback(async () => {
    if (!user?.id) return
    const [preds, jks] = await Promise.all([
      getPredictionsByUser(user.id),
      getJokersByUser(user.id),
    ])
    const predMap = {}
    for (const p of preds) predMap[p.matchId] = p
    setPredictions(predMap)
    setJokers(jks)
  }, [user?.id])

  useEffect(() => { loadUserData() }, [loadUserData])

  // ── Derived state ──────────────────────────────────────────────────────────
  const active  = getActiveMatchday(allMatches)
  const grouped = groupByMatchday(allMatches)

  // Determine what to show: active matchday (always one round)
  const shownMatches = active ? (grouped[active] ?? []) : []
  const roundLabel   = MATCHDAY_LABELS[active] ?? active ?? 'No active round'

  // ── Auto-save on score change ──────────────────────────────────────────────
  function handleScoreChange(matchId, kickoff, field, rawVal) {
    const prev = localRef.current[matchId] ?? {}
    const next = { ...prev, [field]: rawVal }
    localRef.current[matchId] = next

    clearTimeout(debounceRef.current[matchId])
    setSaving(s => ({ ...s, [matchId]: 'pending' }))

    debounceRef.current[matchId] = setTimeout(async () => {
      const { home, away } = localRef.current[matchId] ?? {}
      if (home === '' || away === '' || home === undefined || away === undefined) {
        setSaving(s => ({ ...s, [matchId]: null }))
        return
      }
      const h = Number(home), a = Number(away)
      if (!Number.isInteger(h) || !Number.isInteger(a) || h < 0 || a < 0) {
        setSaving(s => ({ ...s, [matchId]: null }))
        return
      }

      setSaving(s => ({ ...s, [matchId]: 'saving' }))
      try {
        await submitPrediction(user.id, matchId, h, a, kickoff)
        setPredictions(prev => ({
          ...prev,
          [matchId]: {
            ...(prev[matchId] ?? {}),
            homeScore: h, awayScore: a, matchId, userId: user.id,
          },
        }))
        setSaving(s => ({ ...s, [matchId]: 'saved' }))
        setTimeout(() => setSaving(s => ({ ...s, [matchId]: null })), 2000)
      } catch (err) {
        setSaving(s => ({ ...s, [matchId]: 'error' }))
        console.error('Save prediction failed:', err)
      }
    }, 800)
  }

  // ── Joker toggle ───────────────────────────────────────────────────────────
  async function handleJokerToggle(match) {
    if (!active) return
    setJokerLoading(s => ({ ...s, [match.id]: true }))
    try {
      await toggleJoker(user.id, active, match.id, match.kickoff)
      await loadUserData() // refresh jokers + predictions.isJoker
    } catch (err) {
      alert(err.message)
    } finally {
      setJokerLoading(s => ({ ...s, [match.id]: false }))
    }
  }

  // ── Empty states ───────────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="page fade-in">
        <span className="spinner" />
        <p style={{ color: 'var(--text-muted)', fontSize: 13, marginTop: 16 }}>Loading matches…</p>
      </div>
    )
  }

  if (!active || shownMatches.length === 0) {
    return (
      <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingTop: 40 }}>
        <div style={{ width: '100%', maxWidth: 540, margin: '0 auto' }}>
          <Header nav={nav} label="—" />
          <div style={{
            textAlign: 'center', padding: '60px 24px',
            background: 'var(--card)', borderRadius: 16, border: '1px solid var(--border)',
          }}>
            <p style={{ fontSize: 40, marginBottom: 12 }}>⏳</p>
            <p style={{ fontWeight: 600, marginBottom: 6 }}>No active round</p>
            <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              Predictions open when fixtures are synced for the next round.
            </p>
          </div>
        </div>
      </div>
    )
  }

  // Is there already a joker placed for this round?
  const jokerThisRound = jokers[active] ?? null

  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingTop: 32, paddingBottom: 48, alignItems: 'stretch' }}>
      <div style={{ width: '100%', maxWidth: 540, margin: '0 auto' }}>

        <Header nav={nav} label={roundLabel} />

        {/* Joker info banner */}
        <div style={{
          background: 'rgba(212,147,74,0.06)', border: '1px solid rgba(212,147,74,0.2)',
          borderRadius: 10, padding: '10px 16px', marginBottom: 20,
          display: 'flex', alignItems: 'flex-start', gap: 10,
        }}>
          <span style={{ fontSize: 16, marginTop: 2 }}>⚡</span>
          <div>
            <p style={{ fontWeight: 700, fontSize: 13, color: 'var(--gold)' }}>
              {jokerThisRound
                ? `Joker placed on ${allMatches.find(m => m.id === jokerThisRound.matchId)?.home ?? '…'} vs ${allMatches.find(m => m.id === jokerThisRound.matchId)?.away ?? '…'}`
                : 'Joker available for this round'}
            </p>
            <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
              {jokerThisRound
                ? 'Doubles your points for that match. Toggle it off to move it (while unlocked).'
                : 'Tap ⚡ on any match to double your points. One per round.'}
            </p>
          </div>
        </div>

        {/* Scoring reminder */}
        <p style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 18, textAlign: 'center' }}>
          Correct outcome · {STAGE_POINTS[active] ?? 3} pts&nbsp;&nbsp;|&nbsp;&nbsp;Exact score · +2 pts&nbsp;&nbsp;|&nbsp;&nbsp;Joker · ×2
        </p>

        {/* Match cards */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {shownMatches.map(match => {
            const remaining = msToKickoff(match.kickoff)
            const countdown = formatCountdown(remaining)

            return (
              <div key={match.id}>
                {/* Countdown strip above card */}
                {countdown && !isMatchLocked(match.kickoff) && (
                  <p style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: 11, marginBottom: 4, textAlign: 'center',
                    color: countdown.urgent ? '#ff5555' : 'var(--text-muted)',
                    fontWeight: countdown.urgent ? 700 : 400,
                    animation: countdown.urgent ? 'countdownPulse 1.4s ease-in-out infinite' : 'none',
                  }}>
                    {countdown.urgent && '⚠️ '}Kickoff in {countdown.text}
                  </p>
                )}
                {isMatchLocked(match.kickoff) && !isFinished(match.status) && !isLive(match.status) && (
                  <p style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4, textAlign: 'center' }}>
                    🔒 Predictions closed
                  </p>
                )}

                <PredictionCard
                  match={match}
                  prediction={predictions[match.id] ?? null}
                  joker={jokerThisRound}
                  jokerInRound={!!jokerThisRound && jokerThisRound.matchId !== match.id}
                  onScoreChange={(field, val) => handleScoreChange(match.id, match.kickoff, field, val)}
                  onJokerToggle={() => handleJokerToggle(match)}
                  saving={jokerLoading[match.id] ? 'saving' : saving[match.id]}
                />
              </div>
            )
          })}
        </div>

      </div>

      {/* Pulse keyframe (reused from Matches.jsx style) */}
      <style>{`
        @keyframes pulse {
          0%, 100% { opacity: 1; transform: scale(1); }
          50%       { opacity: 0.5; transform: scale(0.8); }
        }
        @keyframes countdownPulse {
          0%, 100% { opacity: 1; }
          50%       { opacity: 0.55; }
        }
        input[type=number]::-webkit-inner-spin-button,
        input[type=number]::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
      `}</style>
    </div>
  )
}

// ── Header sub-component ───────────────────────────────────────────────────────

function Header({ nav, label }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
      <div>
        <p style={{ fontFamily: 'var(--font-heading)', fontSize: 11, letterSpacing: '0.25em', color: 'var(--accent)', marginBottom: 2 }}>
          BPL 2026
        </p>
        <h1 style={{ fontFamily: 'var(--font-heading)', fontSize: 32, color: 'var(--text)' }}>
          Predictions
        </h1>
        {label && (
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 2 }}>{label}</p>
        )}
      </div>
      <button className="btn btn-ghost" style={{ width: 'auto', padding: '8px 14px' }}
        onClick={() => nav('/dashboard')}>
        ← Dashboard
      </button>
    </div>
  )
}
