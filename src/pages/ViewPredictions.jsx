import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { collection, getDocs, query, orderBy } from 'firebase/firestore'
import { db } from '../firebase'
import { useAuth } from '../contexts/AuthContext'
import {
  MATCHDAY_LABELS,
  MATCHDAY_ORDER,
  isFinished,
  isLive,
  filterMatchesByMode,
} from '../services/matches'
import {
  STAGE_POINTS,
  BONUS_WINNER_PTS,
  BONUS_TOP_SCORER_PTS,
  getBonusPrediction,
  isMatchLocked,
  msToKickoff,
} from '../services/predictions'

// ── Countdown helper ───────────────────────────────────────────────────────────

function formatCountdown(ms) {
  if (ms <= 0) return null
  const totalSec = Math.floor(ms / 1000)
  const days  = Math.floor(totalSec / 86400)
  const hrs   = Math.floor((totalSec % 86400) / 3600)
  const mins  = Math.floor((totalSec % 3600) / 60)
  const secs  = totalSec % 60
  const urgent = ms < 60 * 60 * 1000

  let text
  if (days > 0)      text = `${days}d ${hrs}h`
  else if (hrs > 0)  text = `${hrs}h ${mins}m`
  else               text = `${mins}m ${secs}s`

  return { text, urgent }
}

// ── Outcome helper ────────────────────────────────────────────────────────────

function outcome(h, a) {
  if (h > a) return 'H'
  if (a > h) return 'A'
  return 'D'
}

function outcomeLabel(h, a) {
  if (h > a) return 'Home win'
  if (a > h) return 'Away win'
  return 'Draw'
}

// ── Row for a single match prediction ─────────────────────────────────────────

function PredRow({ match, prediction, userId }) {
  const finished = isFinished(match.status)
  const live     = isLive(match.status)
  const locked   = isMatchLocked(match.kickoff)
  const hasPred  = prediction !== undefined && prediction !== null

  const predHome = hasPred ? prediction.homeScore : null
  const predAway = hasPred ? prediction.awayScore : null
  const pts      = hasPred ? prediction.points    : null

  // Countdown for upcoming matches (parent re-renders every second via `now` state)
  const remainingMs = msToKickoff(match.kickoff)
  const countdown   = (!finished && !live && remainingMs > 0) ? formatCountdown(remainingMs) : null

  const correctOutcome = finished && hasPred && predHome !== null && predAway !== null
    && match.homeScore !== null && match.awayScore !== null
    && outcome(predHome, predAway) === outcome(match.homeScore, match.awayScore)

  const exactScore = correctOutcome
    && predHome === match.homeScore
    && predAway === match.awayScore

  return (
    <div style={{
      display: 'grid',
      gridTemplateColumns: '1fr 60px 60px 50px',
      alignItems: 'center',
      gap: 8,
      padding: '10px 14px',
      borderBottom: '1px solid var(--border)',
      fontSize: 13,
    }}>
      {/* Teams */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        <img src={match.homeLogo} alt="" style={{ width: 20, height: 20, objectFit: 'contain', flexShrink: 0 }}
          onError={e => { e.target.style.display = 'none' }} />
        <span style={{ fontSize: 12, color: 'var(--text-muted)', flexShrink: 0 }}>vs</span>
        <img src={match.awayLogo} alt="" style={{ width: 20, height: 20, objectFit: 'contain', flexShrink: 0 }}
          onError={e => { e.target.style.display = 'none' }} />
        <div style={{ minWidth: 0 }}>
          <p style={{ fontWeight: 600, fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {match.home}
          </p>
          <p style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {match.away}
          </p>
        </div>
      </div>

      {/* Actual result / live status / countdown */}
      <div style={{ textAlign: 'center' }}>
        {finished && match.homeScore !== null ? (
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 15, color: 'var(--text)' }}>
            {match.homeScore}–{match.awayScore}
          </span>
        ) : live ? (
          <span style={{ fontSize: 10, color: 'var(--accent)', fontWeight: 700, letterSpacing: '0.05em' }}>LIVE</span>
        ) : locked ? (
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>🔒</span>
        ) : countdown ? (
          <span style={{
            fontFamily: 'var(--font-mono)',
            fontSize: 10,
            color: countdown.urgent ? '#ff5555' : 'var(--text-muted)',
            fontWeight: countdown.urgent ? 700 : 400,
          }}>
            {countdown.text}
          </span>
        ) : (
          <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>–</span>
        )}
      </div>

      {/* Prediction */}
      <div style={{ textAlign: 'center' }}>
        {hasPred && predHome !== null && predAway !== null ? (
          <span style={{
            fontFamily: 'var(--font-mono)', fontSize: 15,
            color: exactScore ? 'var(--gold)' : correctOutcome ? 'var(--accent)' : finished ? 'var(--red)' : 'var(--text)',
          }}>
            {predHome}–{predAway}
          </span>
        ) : (
          <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>–</span>
        )}
      </div>

      {/* Points */}
      <div style={{ textAlign: 'right' }}>
        {pts !== null && pts !== undefined ? (
          <span style={{
            fontSize: 12, fontWeight: 700,
            color: pts > 0 ? 'var(--accent)' : 'var(--text-muted)',
          }}>
            {pts > 0 ? `+${pts}` : '0'}
          </span>
        ) : hasPred && !finished ? (
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>—</span>
        ) : (
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>—</span>
        )}
        {prediction?.isJoker && (
          <span style={{ fontSize: 10, color: 'var(--gold)', display: 'block' }}>⚡</span>
        )}
      </div>
    </div>
  )
}

// ── Main page ──────────────────────────────────────────────────────────────────

export default function ViewPredictions() {
  const nav         = useNavigate()
  const { user }    = useAuth()

  const [users,       setUsers]       = useState([])
  const [matches,     setMatches]     = useState([])
  const [predictions, setPredictions] = useState([])
  const [bonus,       setBonus]       = useState(null)
  const [selectedId,  setSelectedId]  = useState('')
  const [loadingBase, setLoadingBase] = useState(true)
  const [loadingPreds, setLoadingPreds] = useState(false)
  const [now,          setNow]         = useState(Date.now())

  // Tick every second to drive countdown timers
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  // ── Load all users + all matches once ─────────────────────────────────────
  useEffect(() => {
    async function load() {
      const [uSnap, mSnap] = await Promise.all([
        getDocs(query(collection(db, 'users'), orderBy('username', 'asc'))),
        getDocs(query(collection(db, 'matches'), orderBy('kickoff', 'asc'))),
      ])
      setUsers(uSnap.docs.map(d => ({ id: d.id, ...d.data() })))
      setMatches(filterMatchesByMode(mSnap.docs.map(d => ({ id: d.id, ...d.data() }))))
      setLoadingBase(false)
    }
    load()
  }, [])

  // Default to viewing own predictions
  useEffect(() => {
    if (!selectedId && user?.id) setSelectedId(user.id)
  }, [user?.id, selectedId])

  // ── Load predictions when selected user changes ────────────────────────────
  useEffect(() => {
    if (!selectedId) return
    setLoadingPreds(true)
    Promise.all([
      getDocs(query(collection(db, 'predictions'),
        ...[/* where('userId','==',selectedId) — we fetch all then filter for speed */]
      )),
      getBonusPrediction(selectedId),
    ]).then(async ([predSnap, bonusPred]) => {
      const preds = predSnap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .filter(p => p.userId === selectedId)
      setPredictions(preds)
      setBonus(bonusPred)
    }).finally(() => setLoadingPreds(false))
  }, [selectedId])

  // ── Derived: group matches by matchday, join predictions ──────────────────
  const predByMatch = {}
  for (const p of predictions) predByMatch[p.matchId] = p

  // When viewing another player, only show finished matches (hide upcoming picks)
  const isViewingOwn = !selectedId || selectedId === user?.id

  // Build rounds in MATCHDAY_ORDER
  const roundsWithData = MATCHDAY_ORDER
    .map(md => ({
      md,
      matches: matches
        .filter(m => m.matchday === md)
        .filter(m => isViewingOwn || isFinished(m.status)),
    }))
    .filter(r => r.matches.length > 0)

  // True if any match is hidden from other-player view
  const hasHiddenMatches = !isViewingOwn && matches.some(m => !isFinished(m.status))

  // Total points
  const totalMatchPts = predictions.reduce((sum, p) => sum + (p.points ?? 0), 0)
  const bonusPts = (bonus?.winnerPoints ?? 0) + (bonus?.topScorerPoints ?? 0)
  const totalPts = totalMatchPts + bonusPts

  const selectedUser = users.find(u => u.id === selectedId)

  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingTop: 32, paddingBottom: 48, alignItems: 'stretch' }}>
      <div style={{ width: '100%', maxWidth: 620, margin: '0 auto' }}>

        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
          <div>
            <p style={{ fontFamily: 'var(--font-heading)', fontSize: 11, letterSpacing: '0.25em', color: 'var(--accent)', marginBottom: 2 }}>
              BPL 2026
            </p>
            <h1 style={{ fontFamily: 'var(--font-heading)', fontSize: 32, color: 'var(--text)' }}>
              View Predictions
            </h1>
          </div>
          <button className="btn btn-ghost" style={{ width: 'auto', padding: '8px 14px' }}
            onClick={() => nav('/dashboard')}>
            ← Dashboard
          </button>
        </div>

        {/* Player selector */}
        {loadingBase ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 24 }}>
            <span className="spinner" style={{ width: 18, height: 18 }} />
            <span style={{ color: 'var(--text-muted)', fontSize: 13 }}>Loading players…</span>
          </div>
        ) : (
          <div className="input-group" style={{ marginBottom: 24 }}>
            <label className="input-label">View player</label>
            <select
              className="input"
              value={selectedId}
              onChange={e => setSelectedId(e.target.value)}
              style={{ cursor: 'pointer' }}
            >
              <option value="">Select a player…</option>
              {users.map(u => (
                <option key={u.id} value={u.id}>
                  {u.username}{u.id === user?.id ? ' (you)' : ''}
                </option>
              ))}
            </select>
          </div>
        )}

        {!selectedId && !loadingBase && (
          <div style={{
            textAlign: 'center', padding: '48px 24px',
            background: 'var(--card)', borderRadius: 16, border: '1px solid var(--border)',
          }}>
            <p style={{ fontSize: 32, marginBottom: 12 }}>👤</p>
            <p style={{ fontWeight: 600 }}>Select a player above to view their predictions</p>
          </div>
        )}

        {selectedId && loadingPreds && (
          <div style={{ textAlign: 'center', padding: 40 }}>
            <span className="spinner" />
          </div>
        )}

        {selectedId && !loadingPreds && (
          <>
            {/* Hidden-predictions notice for other players */}
            {hasHiddenMatches && (
              <div style={{
                background: 'rgba(122,139,160,0.06)',
                border: '1px solid var(--border)',
                borderRadius: 10, padding: '10px 14px',
                marginBottom: 16,
                display: 'flex', alignItems: 'center', gap: 8,
              }}>
                <span>🔒</span>
                <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                  Predictions for upcoming matches are hidden until kickoff
                </span>
              </div>
            )}

            {/* Summary bar */}
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              background: 'var(--card)', border: '1px solid var(--border)',
              borderRadius: 12, padding: '14px 18px', marginBottom: 20,
            }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <p style={{ fontFamily: 'var(--font-heading)', fontSize: 22, color: 'var(--accent)' }}>
                  {selectedUser?.username ?? '…'}
                </p>
                {selectedUser?.tagline && (
                  <p style={{
                    fontFamily: 'var(--font-heading)', fontStyle: 'italic',
                    fontSize: 15, color: 'var(--bone)', marginTop: 3, lineHeight: 1.3,
                  }}>
                    {selectedUser.tagline}
                  </p>
                )}
                <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: selectedUser?.tagline ? 4 : 2 }}>
                  {predictions.length} predictions submitted
                </p>
              </div>
              <div style={{ textAlign: 'right' }}>
                <p style={{ fontFamily: 'var(--font-heading)', fontSize: 32, color: 'var(--gold)', lineHeight: 1 }}>
                  {totalPts}
                </p>
                <p style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>total pts</p>
              </div>
            </div>

            {/* Rounds */}
            {roundsWithData.map(({ md, matches: roundMatches }) => {
              const label   = MATCHDAY_LABELS[md] ?? md
              const roundPts = roundMatches.reduce((s, m) => s + (predByMatch[m.id]?.points ?? 0), 0)

              return (
                <div key={md} style={{ marginBottom: 24 }}>
                  {/* Round header */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                    <h3 style={{ fontFamily: 'var(--font-heading)', fontSize: 18, color: 'var(--text)' }}>
                      {label}
                    </h3>
                    {roundPts > 0 && (
                      <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)' }}>
                        +{roundPts} pts
                      </span>
                    )}
                  </div>

                  {/* Column headers */}
                  <div style={{
                    display: 'grid', gridTemplateColumns: '1fr 60px 60px 50px',
                    gap: 8, padding: '4px 14px 6px',
                  }}>
                    <span style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Match</span>
                    <span style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', textAlign: 'center' }}>Result</span>
                    <span style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', textAlign: 'center' }}>Pick</span>
                    <span style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', textAlign: 'right' }}>Pts</span>
                  </div>

                  <div style={{ background: 'var(--card)', borderRadius: 12, border: '1px solid var(--border)', overflow: 'hidden' }}>
                    {roundMatches.map(m => (
                      <PredRow
                        key={m.id}
                        match={m}
                        prediction={predByMatch[m.id] ?? null}
                        userId={selectedId}
                      />
                    ))}
                  </div>
                </div>
              )
            })}

            {/* Bonus predictions */}
            <div style={{ marginBottom: 24 }}>
              <h3 style={{ fontFamily: 'var(--font-heading)', fontSize: 18, marginBottom: 8, color: 'var(--text)' }}>
                Bonus Picks
              </h3>
              <div style={{ background: 'var(--card)', borderRadius: 12, border: '1px solid var(--border)', overflow: 'hidden' }}>
                {bonus ? (
                  <div style={{ padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>🏆 World Cup Winner</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span style={{ fontWeight: 600, fontSize: 14 }}>{bonus.worldCupWinner}</span>
                        {bonus.winnerPoints !== null && (
                          <span style={{ fontSize: 12, fontWeight: 700, color: bonus.winnerPoints > 0 ? 'var(--accent)' : 'var(--text-muted)' }}>
                            +{bonus.winnerPoints}
                          </span>
                        )}
                      </div>
                    </div>
                    <div style={{ height: 1, background: 'var(--border)' }} />
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>👟 Top Scorer</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span style={{ fontWeight: 600, fontSize: 14 }}>{bonus.topScorer}</span>
                        {bonus.topScorerPoints !== null && (
                          <span style={{ fontSize: 12, fontWeight: 700, color: bonus.topScorerPoints > 0 ? 'var(--accent)' : 'var(--text-muted)' }}>
                            +{bonus.topScorerPoints}
                          </span>
                        )}
                      </div>
                    </div>
                    {bonusPts > 0 && (
                      <>
                        <div style={{ height: 1, background: 'var(--border)' }} />
                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                          <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--accent)' }}>
                            Bonus total: +{bonusPts} pts
                          </span>
                        </div>
                      </>
                    )}
                  </div>
                ) : (
                  <p style={{ padding: '20px 18px', color: 'var(--text-muted)', fontSize: 13, textAlign: 'center' }}>
                    No bonus picks submitted yet.
                  </p>
                )}
              </div>
            </div>

            {roundsWithData.length === 0 && predictions.length === 0 && (
              <div style={{
                textAlign: 'center', padding: '48px 24px',
                background: 'var(--card)', borderRadius: 16, border: '1px solid var(--border)',
              }}>
                <p style={{ fontSize: 32, marginBottom: 12 }}>📭</p>
                <p style={{ fontWeight: 600 }}>No predictions yet</p>
                <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4 }}>
                  {selectedId === user?.id ? "You haven't made any predictions yet." : "This player hasn't made any predictions yet."}
                </p>
              </div>
            )}
          </>
        )}

      </div>
    </div>
  )
}
