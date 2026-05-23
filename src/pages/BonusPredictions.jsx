import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { collection, getDocs } from 'firebase/firestore'
import { db } from '../firebase'
import { useAuth } from '../contexts/AuthContext'
import {
  submitBonusPrediction,
  getBonusPrediction,
  isBonusLocked,
  BONUS_DEADLINE_MS,
  BONUS_WINNER_PTS,
  BONUS_TOP_SCORER_PTS,
} from '../services/predictions'
import { getPlayers } from '../services/squads'

// ── Countdown to bonus deadline ────────────────────────────────────────────────

function useCountdown() {
  const [ms, setMs] = useState(BONUS_DEADLINE_MS - Date.now())
  useEffect(() => {
    const id = setInterval(() => setMs(BONUS_DEADLINE_MS - Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  return ms
}

function formatDeadline(ms) {
  if (ms <= 0) return null
  const d = Math.floor(ms / 86400000)
  const h = Math.floor((ms % 86400000) / 3600000)
  const m = Math.floor((ms % 3600000) / 60000)
  const s = Math.floor((ms % 60000) / 1000)
  if (d > 0)  return `${d}d ${h}h ${m}m`
  if (h > 0)  return `${h}h ${m}m ${s}s`
  if (m > 0)  return `${m}m ${s}s`
  return `${s}s`
}

// ── Searchable player dropdown ─────────────────────────────────────────────────

function PlayerDropdown({ players, value, onChange, disabled }) {
  const [query,  setQuery]  = useState('')
  const [isOpen, setIsOpen] = useState(false)
  const containerRef = useRef(null)
  const inputRef     = useRef(null)

  // The currently confirmed selection
  const selected = players.find(p => p.name === value) ?? null

  // Normalise a string for fuzzy matching: lowercase + strip diacritics
  function normalise(str) {
    return str.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  }

  // Filter players by query (name or country), cap at 60 results
  const filtered = useMemo(() => {
    const q = normalise(query.trim())
    if (!q) return players.slice(0, 60)
    return players
      .filter(p =>
        normalise(p.name).includes(q) ||
        normalise(p.country).includes(q)
      )
      .slice(0, 60)
  }, [players, query])

  function open() {
    setQuery('')
    setIsOpen(true)
  }

  function close() {
    setIsOpen(false)
    setQuery('')
  }

  function handleSelect(player) {
    onChange(player.name)
    close()
  }

  // Close when focus leaves the whole container
  function handleContainerBlur(e) {
    if (!containerRef.current?.contains(e.relatedTarget)) {
      close()
    }
  }

  // Display text in the input when closed.
  // If the stored value came from manual entry (no player match), show it as-is.
  const closedDisplay = selected
    ? `${selected.flag} ${selected.name}  ·  ${selected.country}`
    : value ?? ''

  if (disabled) {
    return (
      <div className="input" style={{ opacity: 0.7, cursor: 'default', color: value ? 'var(--text)' : 'var(--text-muted)' }}>
        {value
          ? `${selected?.flag ?? ''} ${value}`.trim()
          : '— No pick —'}
      </div>
    )
  }

  return (
    <div ref={containerRef} style={{ position: 'relative' }} onBlur={handleContainerBlur}>
      <input
        ref={inputRef}
        type="text"
        className="input"
        placeholder="Search for a player…"
        value={isOpen ? query : closedDisplay}
        readOnly={!isOpen}
        onFocus={open}
        onChange={e => { setQuery(e.target.value); setIsOpen(true) }}
        style={{ cursor: isOpen ? 'text' : 'pointer', paddingRight: 36 }}
        autoComplete="off"
      />
      {/* Chevron / clear indicator */}
      <span style={{
        position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)',
        color: 'var(--text-muted)', fontSize: 14, pointerEvents: 'none',
      }}>
        {isOpen ? '▲' : '▼'}
      </span>

      {isOpen && (
        <div style={{
          position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0,
          background: 'var(--card)', border: '1px solid var(--border)',
          borderRadius: 8, maxHeight: 240, overflowY: 'auto', zIndex: 100,
          boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
        }}>
          {filtered.length === 0 ? (
            <div style={{ padding: '12px 14px', color: 'var(--text-muted)', fontSize: 13 }}>
              No players found
            </div>
          ) : (
            filtered.map(p => (
              <div
                key={p.playerId}
                tabIndex={-1}
                onMouseDown={e => { e.preventDefault(); handleSelect(p) }}
                style={{
                  padding: '9px 14px', cursor: 'pointer', fontSize: 13, lineHeight: 1.4,
                  borderBottom: '1px solid rgba(255,255,255,0.04)',
                  background: p.name === value ? 'rgba(196,122,58,0.08)' : 'transparent',
                  display: 'flex', alignItems: 'center', gap: 8,
                }}
              >
                <span style={{ fontSize: 16 }}>{p.flag}</span>
                <div>
                  <span style={{ fontWeight: 600 }}>{p.name}</span>
                  <span style={{ color: 'var(--text-muted)', fontSize: 11, marginLeft: 6 }}>
                    {p.country}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  )
}

// ── Main page ──────────────────────────────────────────────────────────────────

export default function BonusPredictions() {
  const nav      = useNavigate()
  const { user } = useAuth()
  const deadline = useCountdown()
  const locked   = isBonusLocked()

  // World Cup teams (from matches collection)
  const [teams,        setTeams]        = useState([])
  const [loadingTeams, setLoadingTeams] = useState(true)

  // Players for top scorer dropdown (from players collection)
  const [players,        setPlayers]        = useState([])
  const [loadingPlayers, setLoadingPlayers] = useState(true)
  const squadsAvailable = players.length > 0

  // Form values
  const [winner,    setWinner]    = useState('')
  const [topScorer, setTopScorer] = useState('')

  // Saved state & UI modes
  const [saved,    setSaved]    = useState(null)   // loaded bonus doc or null
  const [loaded,   setLoaded]   = useState(false)  // true after initial Firestore read
  const [editing,  setEditing]  = useState(false)  // edit mode when picks already exist
  const [saving,   setSaving]   = useState(false)
  const [msg,      setMsg]      = useState('')

  // Show the form when: not locked AND (no existing picks OR user clicked Edit)
  const showForm = !locked && (editing || !saved)

  // ── Load teams from Firestore matches ────────────────────────────────────
  useEffect(() => {
    async function fetchTeams() {
      try {
        const snap = await getDocs(collection(db, 'matches'))
        const names = new Set()
        for (const d of snap.docs) {
          const { home, away } = d.data()
          if (home) names.add(home)
          if (away) names.add(away)
        }
        setTeams([...names].sort())
      } finally {
        setLoadingTeams(false)
      }
    }
    fetchTeams()
  }, [])

  // ── Load players from Firestore players collection ──────────────────────
  useEffect(() => {
    getPlayers()
      .then(setPlayers)
      .catch(() => {})
      .finally(() => setLoadingPlayers(false))
  }, [])

  // ── Load existing prediction ─────────────────────────────────────────────
  useEffect(() => {
    if (!user?.id) return
    getBonusPrediction(user.id)
      .then(p => {
        if (p) {
          setSaved(p)
          setWinner(p.worldCupWinner ?? '')
          setTopScorer(p.topScorer ?? '')
        }
      })
      .finally(() => setLoaded(true))
  }, [user?.id])

  async function handleSubmit(e) {
    e.preventDefault()
    if (!winner)           { setMsg('Please select a World Cup winner.'); return }
    if (!topScorer.trim()) { setMsg('Please enter a top scorer name.'); return }

    setSaving(true)
    setMsg('')
    try {
      await submitBonusPrediction(user.id, winner, topScorer.trim())
      setSaved({ worldCupWinner: winner, topScorer: topScorer.trim() })
      setEditing(false)  // back to read-only view
      setMsg('✓ Bonus predictions saved!')
    } catch (err) {
      setMsg(`Error: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  const deadlineLabel = formatDeadline(deadline)

  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingTop: 32, paddingBottom: 48, alignItems: 'stretch' }}>
      <div style={{ width: '100%', maxWidth: 540, margin: '0 auto' }}>

        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
          <div>
            <p style={{ fontFamily: 'var(--font-heading)', fontSize: 11, letterSpacing: '0.25em', color: 'var(--accent)', marginBottom: 2 }}>
              BPL 2026
            </p>
            <h1 style={{ fontFamily: 'var(--font-heading)', fontSize: 32, color: 'var(--text)' }}>
              Bonus Picks
            </h1>
          </div>
          <button className="btn btn-ghost" style={{ width: 'auto', padding: '8px 14px' }}
            onClick={() => nav('/dashboard')}>
            ← Dashboard
          </button>
        </div>

        {/* Deadline banner */}
        {locked ? (
          <div style={{
            background: 'rgba(255,23,68,0.06)', border: '1px solid rgba(255,23,68,0.2)',
            borderRadius: 10, padding: '12px 16px', marginBottom: 20,
            display: 'flex', alignItems: 'center', gap: 10,
          }}>
            <span style={{ fontSize: 16 }}>🔒</span>
            <div>
              <p style={{ fontWeight: 700, fontSize: 13, color: 'var(--red)' }}>Bonus predictions are locked</p>
              <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                The window closed at the first kick-off on June 11, 2026.
              </p>
            </div>
          </div>
        ) : (
          <div style={{
            background: 'rgba(212,147,74,0.06)', border: '1px solid rgba(212,147,74,0.2)',
            borderRadius: 10, padding: '12px 16px', marginBottom: 20,
            display: 'flex', alignItems: 'center', gap: 10,
          }}>
            <span style={{ fontSize: 16 }}>⏳</span>
            <div>
              <p style={{ fontWeight: 700, fontSize: 13, color: 'var(--gold)' }}>
                Closes in {deadlineLabel ?? 'soon'}
              </p>
              <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                Locks at 19:00 UTC on June 11 — before the first match kicks off.
              </p>
            </div>
          </div>
        )}

        {/* Points info */}
        <div style={{ display: 'flex', gap: 10, marginBottom: 24 }}>
          {[
            { icon: '🏆', label: 'World Cup Winner', pts: BONUS_WINNER_PTS },
            { icon: '👟', label: 'Top Scorer',        pts: BONUS_TOP_SCORER_PTS },
          ].map(({ icon, label, pts }) => (
            <div key={label} style={{
              flex: 1, background: 'var(--card)', border: '1px solid var(--border)',
              borderRadius: 12, padding: '14px 16px', textAlign: 'center',
            }}>
              <div style={{ fontSize: 24, marginBottom: 4 }}>{icon}</div>
              <div style={{ fontFamily: 'var(--font-heading)', fontSize: 28, color: 'var(--gold)' }}>
                +{pts}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{label}</div>
            </div>
          ))}
        </div>

        {/* ── Card: read-only view with Edit button ── */}
        {loaded && saved && !showForm && (
          <div className="card" style={{ maxWidth: '100%' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
              <h2 style={{ fontFamily: 'var(--font-heading)', fontSize: 26 }}>
                {locked ? 'Your Picks' : 'Your Picks'}
              </h2>
              {!locked && (
                <button
                  className="btn btn-secondary"
                  style={{ width: 'auto', padding: '7px 16px', fontSize: 13 }}
                  onClick={() => { setEditing(true); setMsg('') }}
                >
                  ✏️ Edit
                </button>
              )}
            </div>

            {/* Winner display */}
            <div className="input-group">
              <label className="input-label">🏆 World Cup Winner</label>
              <div className="input" style={{ opacity: 0.85, cursor: 'default' }}>
                {saved.worldCupWinner || '— No pick —'}
              </div>
            </div>

            {/* Top scorer display */}
            <div className="input-group">
              <label className="input-label">👟 Top Scorer (Golden Boot)</label>
              <div className="input" style={{ opacity: 0.85, cursor: 'default' }}>
                {saved.topScorer || '— No pick —'}
              </div>
              <p style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                Ties are handled fairly — any shared Golden Boot winner counts.
              </p>
            </div>

            {/* Points awarded post-tournament */}
            {saved?.winnerPoints !== null && saved?.winnerPoints !== undefined && (
              <div style={{
                background: 'var(--bg)', border: '1px solid var(--border)',
                borderRadius: 10, padding: '12px 16px', marginTop: 8,
              }}>
                <p style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 8 }}>
                  Points Awarded
                </p>
                <div style={{ display: 'flex', gap: 16 }}>
                  <div>
                    <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>Winner: </span>
                    <span style={{ fontWeight: 700, fontSize: 14, color: saved.winnerPoints > 0 ? 'var(--accent)' : 'var(--text-muted)' }}>
                      +{saved.winnerPoints} pts
                    </span>
                  </div>
                  <div>
                    <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>Top scorer: </span>
                    <span style={{ fontWeight: 700, fontSize: 14, color: saved.topScorerPoints > 0 ? 'var(--accent)' : 'var(--text-muted)' }}>
                      +{saved.topScorerPoints} pts
                    </span>
                  </div>
                </div>
              </div>
            )}

            {msg && (
              <p style={{
                fontSize: 13, marginTop: 16, padding: '10px 14px', borderRadius: 8,
                color:      msg.startsWith('Error') ? 'var(--red)'    : 'var(--accent)',
                background: msg.startsWith('Error') ? 'rgba(255,23,68,0.06)' : 'rgba(196,122,58,0.06)',
                border:     msg.startsWith('Error') ? '1px solid rgba(255,23,68,0.2)' : '1px solid rgba(196,122,58,0.2)',
              }}>
                {msg}
              </p>
            )}
          </div>
        )}

        {/* ── Card: editable form ── */}
        {showForm && (
          <div className="card" style={{ maxWidth: '100%' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
              <h2 style={{ fontFamily: 'var(--font-heading)', fontSize: 26 }}>
                {saved ? 'Update Picks' : 'Make Your Picks'}
              </h2>
              {saved && (
                <button
                  className="btn btn-ghost"
                  style={{ width: 'auto', padding: '7px 16px', fontSize: 13 }}
                  onClick={() => { setEditing(false); setMsg('') }}
                >
                  Cancel
                </button>
              )}
            </div>

            <form onSubmit={handleSubmit}>
              {/* World Cup Winner */}
              <div className="input-group">
                <label className="input-label" htmlFor="winner-select">
                  🏆 World Cup Winner
                </label>
                {loadingTeams ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 0' }}>
                    <span className="spinner" style={{ width: 16, height: 16 }} />
                    <span style={{ color: 'var(--text-muted)', fontSize: 13 }}>Loading teams…</span>
                  </div>
                ) : (
                  <select
                    id="winner-select"
                    value={winner}
                    onChange={e => setWinner(e.target.value)}
                    className="input"
                    style={{ cursor: 'pointer' }}
                  >
                    <option value="">Select a team…</option>
                    {teams.map(t => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                )}
              </div>

              {/* Top Scorer */}
              <div className="input-group">
                <label className="input-label" htmlFor="top-scorer">
                  👟 Top Scorer (Golden Boot)
                </label>
                {loadingPlayers ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 0' }}>
                    <span className="spinner" style={{ width: 16, height: 16 }} />
                    <span style={{ color: 'var(--text-muted)', fontSize: 13 }}>Loading players…</span>
                  </div>
                ) : squadsAvailable ? (
                  <PlayerDropdown
                    players={players}
                    value={topScorer}
                    onChange={setTopScorer}
                    disabled={false}
                  />
                ) : (
                  /* Fallback text input when squads not yet synced */
                  <>
                    <input
                      id="top-scorer"
                      type="text"
                      className="input"
                      placeholder="e.g. Erling Haaland"
                      value={topScorer}
                      onChange={e => setTopScorer(e.target.value)}
                      maxLength={80}
                    />
                    <p style={{ fontSize: 11, color: 'var(--gold)', marginTop: 4 }}>
                      ⚠️ Squads not confirmed yet — type a player name manually.
                    </p>
                  </>
                )}
                <p style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                  Ties are handled fairly — any shared Golden Boot winner counts.
                </p>
              </div>

              {/* Points awarded (post-tournament) */}
              {saved?.winnerPoints !== null && saved?.winnerPoints !== undefined && (
                <div style={{
                  background: 'var(--bg)', border: '1px solid var(--border)',
                  borderRadius: 10, padding: '12px 16px', marginBottom: 20,
                }}>
                  <p style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 8 }}>
                    Points Awarded
                  </p>
                  <div style={{ display: 'flex', gap: 16 }}>
                    <div>
                      <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>Winner: </span>
                      <span style={{ fontWeight: 700, fontSize: 14, color: saved.winnerPoints > 0 ? 'var(--accent)' : 'var(--text-muted)' }}>
                        +{saved.winnerPoints} pts
                      </span>
                    </div>
                    <div>
                      <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>Top scorer: </span>
                      <span style={{ fontWeight: 700, fontSize: 14, color: saved.topScorerPoints > 0 ? 'var(--accent)' : 'var(--text-muted)' }}>
                        +{saved.topScorerPoints} pts
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {msg && (
                <p style={{
                  fontSize: 13, marginBottom: 16, padding: '10px 14px', borderRadius: 8,
                  color:      msg.startsWith('Error') ? 'var(--red)'    : 'var(--accent)',
                  background: msg.startsWith('Error') ? 'rgba(255,23,68,0.06)' : 'rgba(196,122,58,0.06)',
                  border:     msg.startsWith('Error') ? '1px solid rgba(255,23,68,0.2)' : '1px solid rgba(196,122,58,0.2)',
                }}>
                  {msg}
                </p>
              )}

              <button type="submit" className="btn btn-gold" disabled={saving}>
                {saving
                  ? <><span className="spinner" /> Saving…</>
                  : saved ? '💾 Update Picks' : '🎯 Submit Picks'}
              </button>
            </form>
          </div>
        )}

        {/* Loading skeleton while fetching existing prediction */}
        {!loaded && !locked && (
          <div className="card" style={{ maxWidth: '100%', textAlign: 'center', padding: '40px 24px' }}>
            <span className="spinner" />
            <p style={{ color: 'var(--text-muted)', fontSize: 13, marginTop: 16 }}>Loading your picks…</p>
          </div>
        )}

      </div>
    </div>
  )
}
