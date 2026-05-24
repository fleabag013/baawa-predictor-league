import { useState, useEffect, useRef, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { collection, getDocs, query, where } from 'firebase/firestore'
import { db } from '../firebase'
import { useAuth } from '../contexts/AuthContext'
import {
  subscribeToMatches,
  getActiveMatchday,
  MATCHDAY_LABELS,
  formatKickoff,
  isFinished,
  isLive,
} from '../services/matches'
import {
  submitPrediction,
  isMatchLocked,
  msToKickoff,
} from '../services/predictions'
import MountainRidge from '../components/MountainRidge'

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
  if (days > 0)      text = `${days}d ${hrs}h`
  else if (hrs > 0)  text = `${hrs}h ${mins}m`
  else               text = `${mins}m ${secs}s`

  return { text, urgent }
}

// ── Quick pick card ───────────────────────────────────────────────────────────

function QuickPickCard({ match, onSaved }) {
  const { user } = useAuth()
  const [home, setHome] = useState('')
  const [away, setAway] = useState('')
  const [saved, setSaved]   = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError]   = useState('')
  const [countdown, setCountdown] = useState(null)
  const debounceRef = useRef(null)
  const locked = isMatchLocked(match.kickoff)

  // Countdown tick
  useEffect(() => {
    if (locked) return
    const update = () => {
      const ms = msToKickoff(match.kickoff)
      setCountdown(formatCountdown(ms))
    }
    update()
    const id = setInterval(update, 1000)
    return () => clearInterval(id)
  }, [match.kickoff, locked])

  // Debounced auto-save
  const save = useCallback(async (h, a) => {
    if (h === '' || a === '' || isMatchLocked(match.kickoff)) return
    const hi = parseInt(h, 10)
    const ai = parseInt(a, 10)
    if (isNaN(hi) || isNaN(ai) || hi < 0 || ai < 0) return

    setSaving(true)
    setError('')
    try {
      await submitPrediction(user.id, match.id, hi, ai, match.kickoff)
      setSaved(true)
      onSaved(match.id)
    } catch (err) {
      setError(err.message ?? 'Save failed')
    } finally {
      setSaving(false)
    }
  }, [user?.id, match.id, match.kickoff, onSaved])

  function handleChange(side, val) {
    // Only allow single digit (0-9)
    const clean = val.replace(/[^0-9]/g, '').slice(-1)
    if (side === 'home') setHome(clean)
    else setAway(clean)
    setSaved(false)
    setError('')

    clearTimeout(debounceRef.current)
    const newHome = side === 'home' ? clean : home
    const newAway = side === 'away' ? clean : away
    if (newHome !== '' && newAway !== '') {
      debounceRef.current = setTimeout(() => save(newHome, newAway), 800)
    }
  }

  if (locked) return null  // locked matches don't show in picks-left

  return (
    <div style={{
      background: 'var(--card)',
      border: `1px solid ${saved ? 'rgba(196,122,58,0.45)' : 'var(--border)'}`,
      borderRadius: 12,
      padding: '14px 16px',
      transition: 'border-color 0.2s',
    }}>
      {/* Teams + score inputs */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        {/* Home team */}
        <div style={{ flex: 1 }}>
          <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', marginBottom: 2, textAlign: 'right' }}>
            {match.home}
          </p>
          {match.homeLogo && (
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 6 }}>
              <img src={match.homeLogo} alt={match.home} style={{ width: 28, height: 28, objectFit: 'contain' }}
                onError={e => { e.target.style.display = 'none' }} />
            </div>
          )}
        </div>

        {/* Score inputs */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 100, justifyContent: 'center' }}>
          <input
            type="tel"
            inputMode="numeric"
            value={home}
            onChange={e => handleChange('home', e.target.value)}
            placeholder="0"
            style={{
              width: 42, height: 44,
              background: 'var(--bg)',
              border: `1px solid ${home !== '' ? 'var(--accent)' : 'var(--border)'}`,
              borderRadius: 8,
              fontFamily: 'var(--font-mono)',
              fontSize: 20, fontWeight: 700,
              color: 'var(--accent)',
              textAlign: 'center',
              outline: 'none',
            }}
          />
          <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-muted)', fontSize: 18 }}>:</span>
          <input
            type="tel"
            inputMode="numeric"
            value={away}
            onChange={e => handleChange('away', e.target.value)}
            placeholder="0"
            style={{
              width: 42, height: 44,
              background: 'var(--bg)',
              border: `1px solid ${away !== '' ? 'var(--accent)' : 'var(--border)'}`,
              borderRadius: 8,
              fontFamily: 'var(--font-mono)',
              fontSize: 20, fontWeight: 700,
              color: 'var(--accent)',
              textAlign: 'center',
              outline: 'none',
            }}
          />
        </div>

        {/* Away team */}
        <div style={{ flex: 1 }}>
          {match.awayLogo && (
            <div style={{ display: 'flex', justifyContent: 'flex-start', marginBottom: 6 }}>
              <img src={match.awayLogo} alt={match.away} style={{ width: 28, height: 28, objectFit: 'contain' }}
                onError={e => { e.target.style.display = 'none' }} />
            </div>
          )}
          <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', marginTop: 2 }}>
            {match.away}
          </p>
        </div>
      </div>

      {/* Status bar */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        marginTop: 10, paddingTop: 8, borderTop: '1px solid var(--border)',
      }}>
        {/* Kickoff / countdown */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {countdown ? (
            <span style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 12,
              color: countdown.urgent ? 'var(--red)' : 'var(--text-muted)',
            }}>
              🕐 {countdown.text}
            </span>
          ) : (
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              {formatKickoff(match.kickoff)}
            </span>
          )}
        </div>

        {/* Save state */}
        <div style={{ fontSize: 12 }}>
          {saving && <span className="spinner" style={{ width: 14, height: 14, borderWidth: 2 }} />}
          {saved && !saving && (
            <span style={{ color: 'var(--accent)', fontWeight: 600 }}>✓ Saved</span>
          )}
          {error && (
            <span style={{ color: 'var(--red)', fontSize: 11 }}>{error}</span>
          )}
          {!saving && !saved && !error && home !== '' && away !== '' && (
            <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>saving…</span>
          )}
        </div>
      </div>
    </div>
  )
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function PicksLeft() {
  const { user } = useAuth()
  const nav      = useNavigate()

  const [matches, setMatches]       = useState([])
  const [predMatchIds, setPredMatchIds] = useState(new Set())
  const [savedMatchIds, setSavedMatchIds] = useState(new Set())
  const [activeRound, setActiveRound] = useState(null)
  const [loading, setLoading]       = useState(true)

  // Subscribe to matches (real-time)
  useEffect(() => {
    const unsub = subscribeToMatches(data => {
      setMatches(data)
      const round = getActiveMatchday(data)
      setActiveRound(round)
    })
    return unsub
  }, [])

  // Load existing predictions once
  useEffect(() => {
    if (!user?.id) return
    getDocs(query(collection(db, 'predictions'), where('userId', '==', user.id)))
      .then(snap => {
        const ids = new Set(snap.docs.map(d => d.data().matchId))
        setPredMatchIds(ids)
        setLoading(false)
      })
      .catch(err => { console.error('PicksLeft load error:', err); setLoading(false) })
  }, [user?.id])

  // When a prediction is auto-saved in a card, add to savedMatchIds
  const handleSaved = useCallback(matchId => {
    setSavedMatchIds(prev => new Set([...prev, matchId]))
  }, [])

  // Active round matches that are not locked and not yet predicted (or just saved)
  const activeMatches = activeRound
    ? matches.filter(m => m.matchday === activeRound && !isFinished(m.status) && !isLive(m.status))
    : []

  const unpickedMatches = activeMatches.filter(m =>
    !predMatchIds.has(m.id) && !savedMatchIds.has(m.id) && !isMatchLocked(m.kickoff)
  )

  const allDone = !loading && (unpickedMatches.length === 0)

  const roundLabel = MATCHDAY_LABELS[activeRound] ?? activeRound

  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingTop: 32, paddingBottom: 56, alignItems: 'stretch' }}>
      <div style={{ width: '100%', maxWidth: 480, margin: '0 auto' }}>

        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
          <div>
            <p className="kicker" style={{ marginBottom: 4, color: 'var(--accent)' }}>
              {roundLabel ?? 'BPL 2026'}
            </p>
            <h1 style={{ fontFamily: 'var(--font-heading)', fontSize: 30, color: 'var(--text)' }}>
              Picks Left
            </h1>
          </div>
          <button className="btn btn-ghost" style={{ width: 'auto', padding: '8px 14px' }} onClick={() => nav('/dashboard')}>
            ← Dashboard
          </button>
        </div>

        {/* Loading */}
        {loading && (
          <div style={{ textAlign: 'center', padding: 60 }}>
            <span className="spinner" />
            <p style={{ color: 'var(--text-muted)', fontSize: 13, marginTop: 16 }}>Loading picks…</p>
          </div>
        )}

        {/* Empty / all done */}
        {!loading && allDone && (
          <div style={{ textAlign: 'center', paddingTop: 20 }}>
            <div style={{ marginBottom: 8 }}>
              <MountainRidge height={120} opacity={0.6} />
            </div>
            <p style={{
              fontFamily: 'var(--font-heading)',
              fontStyle: 'italic',
              fontSize: 22,
              color: 'var(--accent)',
              marginBottom: 8,
            }}>
              All picks in.
            </p>
            <p style={{ fontSize: 14, color: 'var(--text-muted)', lineHeight: 1.6 }}>
              See you at the summit.
            </p>
            <button
              className="btn btn-secondary"
              style={{ marginTop: 28, maxWidth: 240, marginLeft: 'auto', marginRight: 'auto' }}
              onClick={() => nav('/predictions')}
            >
              View All Predictions →
            </button>
          </div>
        )}

        {/* No active round */}
        {!loading && !activeRound && !allDone && (
          <div style={{
            textAlign: 'center', padding: '48px 24px',
            background: 'var(--card)', borderRadius: 16, border: '1px solid var(--border)',
          }}>
            <p style={{ fontSize: 32, marginBottom: 12 }}>📅</p>
            <p style={{ fontWeight: 600 }}>No active round right now</p>
            <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 6 }}>
              Check back when the next round of matches is open.
            </p>
          </div>
        )}

        {/* Picks list */}
        {!loading && !allDone && unpickedMatches.length > 0 && (
          <>
            {/* Progress */}
            <div style={{
              background: 'rgba(196,122,58,0.06)',
              border: '1px solid rgba(196,122,58,0.18)',
              borderRadius: 10, padding: '10px 14px',
              display: 'flex', alignItems: 'center', gap: 8,
              marginBottom: 20,
            }}>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 18, color: 'var(--gold)', fontWeight: 700 }}>
                {unpickedMatches.length}
              </span>
              <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                {unpickedMatches.length === 1 ? 'pick' : 'picks'} remaining this round — scores auto-save as you type
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {unpickedMatches.map(m => (
                <QuickPickCard key={m.id} match={m} onSaved={handleSaved} />
              ))}
            </div>
          </>
        )}

        {/* Link to full predictions */}
        {!loading && (
          <div style={{ textAlign: 'center', marginTop: 28 }}>
            <button
              className="btn btn-ghost"
              style={{ width: 'auto', padding: '8px 16px', fontSize: 13 }}
              onClick={() => nav('/predictions')}
            >
              All predictions & joker →
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
