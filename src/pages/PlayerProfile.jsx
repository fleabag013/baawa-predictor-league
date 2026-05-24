import { useState, useEffect } from 'react'
import { useParams, useLocation, useNavigate } from 'react-router-dom'
import { collection, getDocs, doc, getDoc, query, orderBy } from 'firebase/firestore'
import { db } from '../firebase'
import { useAuth } from '../contexts/AuthContext'
import {
  MATCHDAY_LABELS, MATCHDAY_ORDER, isFinished,
  filterMatchesByMode,
} from '../services/matches'
import { getBonusPrediction } from '../services/predictions'

// ── Helpers ───────────────────────────────────────────────────────────────────

const MEDAL = { 1: '🥇', 2: '🥈', 3: '🥉' }

function outcome(h, a) {
  if (h > a) return 'H'
  if (a > h) return 'A'
  return 'D'
}

// ── Player Profile Page ───────────────────────────────────────────────────────

export default function PlayerProfile() {
  const { userId }    = useParams()
  const location      = useLocation()
  const nav           = useNavigate()
  const { user: me }  = useAuth()

  const [profileUser,  setProfileUser]  = useState(null)
  const [matches,      setMatches]      = useState([])
  const [predictions,  setPredictions]  = useState([])
  const [bonus,        setBonus]        = useState(null)
  const [loading,      setLoading]      = useState(true)
  const [notFound,     setNotFound]     = useState(false)

  // Rank / pts / identity can be passed from Leaderboard via router state for instant display
  const passedRank     = location.state?.rank     ?? null
  const passedPts      = location.state?.totalPts ?? null
  const passedUsername = location.state?.username ?? null
  const passedTagline  = location.state?.tagline  ?? undefined // undefined = "not passed" vs null = "no tagline"

  useEffect(() => {
    async function load() {
      try {
        const [userSnap, matchSnap, predSnap, bonusPred] = await Promise.all([
          getDoc(doc(db, 'users', userId)),
          getDocs(query(collection(db, 'matches'), orderBy('kickoff', 'asc'))),
          getDocs(collection(db, 'predictions')),
          getBonusPrediction(userId),
        ])

        if (!userSnap.exists()) { setNotFound(true); setLoading(false); return }

        setProfileUser({ id: userSnap.id, ...userSnap.data() })
        setMatches(filterMatchesByMode(matchSnap.docs.map(d => ({ id: d.id, ...d.data() }))))
        setPredictions(
          predSnap.docs.map(d => ({ id: d.id, ...d.data() })).filter(p => p.userId === userId)
        )
        setBonus(bonusPred)
      } catch (err) {
        console.error('PlayerProfile load error:', err)
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [userId])

  const isOwnProfile = me?.id === userId

  // ── Derived stats ─────────────────────────────────────────────────────────

  const predByMatch = {}
  for (const p of predictions) predByMatch[p.matchId] = p

  const matchPts = predictions.reduce((s, p) => s + (p.points ?? 0), 0)
  const bonusPts = (bonus?.winnerPoints ?? 0) + (bonus?.topScorerPoints ?? 0)
  const totalPts  = matchPts + bonusPts

  const correctOutcomes = predictions.filter(p => {
    const m = matches.find(m => m.id === p.matchId)
    if (!m || !isFinished(m.status) || m.homeScore === null) return false
    if (p.homeScore === null || p.awayScore === null) return false
    return outcome(p.homeScore, p.awayScore) === outcome(m.homeScore, m.awayScore)
  }).length

  const exactScores = predictions.filter(p => {
    const m = matches.find(m => m.id === p.matchId)
    if (!m || !isFinished(m.status) || m.homeScore === null) return false
    return p.homeScore === m.homeScore && p.awayScore === m.awayScore
  }).length

  // Other players only see finished matches
  const visibleMatches = isOwnProfile ? matches : matches.filter(m => isFinished(m.status))
  const hasHidden = !isOwnProfile && matches.some(m => !isFinished(m.status))

  const roundsWithData = MATCHDAY_ORDER
    .map(md => ({ md, matches: visibleMatches.filter(m => m.matchday === md) }))
    .filter(r => r.matches.length > 0)

  const rankLabel = passedRank ? (MEDAL[passedRank] ?? `#${passedRank}`) : null
  const rankColor = passedRank && passedRank <= 3 ? 'var(--gold)' : 'var(--text-muted)'

  // Use Firestore data once loaded, fall back to leaderboard state for instant render
  const displayUsername = profileUser?.username ?? passedUsername
  const displayTagline  = profileUser ? (profileUser.tagline ?? null) : passedTagline

  // ── Not-found state ───────────────────────────────────────────────────────

  if (!loading && notFound) {
    return (
      <div className="page">
        <div style={{ textAlign: 'center' }}>
          <p style={{ fontSize: 40, marginBottom: 12 }}>👤</p>
          <h2 style={{ fontFamily: 'var(--font-heading)', marginBottom: 8 }}>Player not found</h2>
          <button className="btn btn-ghost" style={{ width: 'auto' }} onClick={() => nav('/leaderboard')}>
            ← Leaderboard
          </button>
        </div>
      </div>
    )
  }

  // ── No state passed and still loading: show spinner ───────────────────────
  if (loading && !displayUsername) {
    return (
      <div className="page">
        <span className="spinner" />
      </div>
    )
  }

  return (
    <div
      className="page fade-in"
      style={{ justifyContent: 'flex-start', paddingTop: 32, paddingBottom: 56, alignItems: 'stretch' }}
    >
      <div style={{ width: '100%', maxWidth: 580, margin: '0 auto' }}>

        {/* ── Nav bar ── */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
          <button
            className="btn btn-ghost"
            style={{ width: 'auto', padding: '8px 14px' }}
            onClick={() => nav(-1)}
          >
            ← Back
          </button>
          {isOwnProfile && (
            <span style={{ fontSize: 12, color: 'var(--text-muted)', fontStyle: 'italic' }}>
              That's you 👋
            </span>
          )}
        </div>

        {/* ── Profile hero card ── */}
        <div style={{
          background: 'var(--card)',
          border: '1px solid var(--border)',
          borderRadius: 20,
          padding: '28px 24px 24px',
          marginBottom: 12,
          position: 'relative',
          overflow: 'hidden',
        }}>
          {/* Glacier glow */}
          <div style={{
            position: 'absolute', top: -60, right: -60,
            width: 220, height: 220,
            background: 'radial-gradient(circle, rgba(56,189,248,0.09) 0%, transparent 70%)',
            pointerEvents: 'none',
          }} />

          {/* Rank badge — absolute top-right */}
          {rankLabel && (
            <div style={{
              position: 'absolute',
              top: 20, right: 20,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 2,
            }}>
              <span style={{
                fontFamily: passedRank <= 3 ? 'var(--font-body)' : 'var(--font-mono)',
                fontSize: passedRank <= 3 ? 34 : 26,
                color: rankColor,
                lineHeight: 1,
              }}>
                {rankLabel}
              </span>
              <span style={{
                fontSize: 9,
                color: 'var(--text-muted)',
                textTransform: 'uppercase',
                letterSpacing: '0.1em',
              }}>
                rank
              </span>
            </div>
          )}

          {/* Username */}
          <h1 style={{
            fontFamily: 'var(--font-heading)',
            fontWeight: 800,
            fontSize: 42,
            color: 'var(--accent)',
            lineHeight: 1,
            marginBottom: 16,
            paddingRight: rankLabel ? 72 : 0,
          }}>
            {displayUsername}
          </h1>

          {/* Battle cry */}
          {displayTagline ? (
            <div style={{
              borderLeft: '3px solid var(--glacier)',
              paddingLeft: 14,
            }}>
              <p style={{
                fontFamily: 'var(--font-heading)',
                fontStyle: 'italic',
                fontWeight: 600,
                fontSize: 19,
                color: 'var(--snow)',
                lineHeight: 1.4,
              }}>
                "{displayTagline}"
              </p>
            </div>
          ) : displayTagline === null ? (
            <p style={{
              fontSize: 13,
              color: 'var(--text-muted)',
              fontStyle: 'italic',
              borderLeft: '2px solid var(--border)',
              paddingLeft: 12,
            }}>
              No battle cry yet
            </p>
          ) : null /* still loading tagline */ }
        </div>

        {/* ── Stats grid ── */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: 24 }}>
          {[
            { label: 'Points',   value: loading ? '…' : totalPts,       color: 'var(--gold)',    mono: true  },
            { label: 'Rank',     value: rankLabel ?? '—',                color: rankColor,        mono: false },
            { label: '✓ Correct', value: correctOutcomes || '–', color: 'var(--accent)', mono: true },
            { label: '🎯 Exact',  value: exactScores || '–',     color: 'var(--accent)', mono: true },
          ].map(s => (
            <div key={s.label} style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
              borderRadius: 12,
              padding: '14px 6px',
              textAlign: 'center',
            }}>
              <p style={{
                fontFamily: s.mono ? 'var(--font-mono)' : 'var(--font-body)',
                fontSize: 24,
                fontWeight: s.mono ? 400 : 700,
                color: s.color,
                lineHeight: 1,
                marginBottom: 5,
              }}>
                {s.value}
              </p>
              <p style={{
                fontSize: 9,
                color: 'var(--text-muted)',
                textTransform: 'uppercase',
                letterSpacing: '0.07em',
                lineHeight: 1.3,
              }}>
                {s.label}
              </p>
            </div>
          ))}
        </div>

        {/* ── Bonus picks ── */}
        <h3 style={{
          fontFamily: 'var(--font-heading)', fontWeight: 700,
          fontSize: 20, color: 'var(--text)', marginBottom: 10,
        }}>
          Bonus Picks
        </h3>
        <div style={{
          background: 'var(--card)', borderRadius: 12,
          border: '1px solid var(--border)', overflow: 'hidden', marginBottom: 28,
        }}>
          {bonus ? (
            <div style={{ padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 12 }}>
              {[
                { icon: '🏆', label: 'World Cup Winner', pick: bonus.worldCupWinner, pts: bonus.winnerPoints },
                { icon: '👟', label: 'Golden Boot',      pick: bonus.topScorer,      pts: bonus.topScorerPoints },
              ].map((row, i) => (
                <div key={row.label}>
                  {i > 0 && <div style={{ height: 1, background: 'var(--border)', marginBottom: 12 }} />}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                      {row.icon} {row.label}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span style={{ fontWeight: 600, fontSize: 14 }}>{row.pick ?? '—'}</span>
                      {row.pts !== null && row.pts !== undefined && (
                        <span style={{
                          fontSize: 12, fontWeight: 700,
                          color: row.pts > 0 ? 'var(--accent)' : 'var(--text-muted)',
                        }}>
                          +{row.pts}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
              {bonusPts > 0 && (
                <>
                  <div style={{ height: 1, background: 'var(--border)' }} />
                  <p style={{ fontSize: 13, fontWeight: 700, color: 'var(--accent)', textAlign: 'right' }}>
                    Bonus total: +{bonusPts} pts
                  </p>
                </>
              )}
            </div>
          ) : (
            <p style={{ padding: '20px 18px', color: 'var(--text-muted)', fontSize: 13, textAlign: 'center' }}>
              No bonus picks submitted
            </p>
          )}
        </div>

        {/* ── Predictions ── */}
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 10 }}>
          <h3 style={{ fontFamily: 'var(--font-heading)', fontWeight: 700, fontSize: 20, color: 'var(--text)' }}>
            Predictions
          </h3>
          {!isOwnProfile && (
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>finished matches only</span>
          )}
        </div>

        {/* Hidden picks notice */}
        {hasHidden && (
          <div style={{
            background: 'rgba(107,135,164,0.06)', border: '1px solid var(--border)',
            borderRadius: 10, padding: '10px 14px', marginBottom: 14,
            display: 'flex', alignItems: 'center', gap: 8,
          }}>
            <span>🔒</span>
            <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              Picks for upcoming matches are hidden until kickoff
            </span>
          </div>
        )}

        {/* Rounds */}
        {roundsWithData.map(({ md, matches: roundMatches }) => {
          const label    = MATCHDAY_LABELS[md] ?? md
          const roundPts = roundMatches.reduce((s, m) => s + (predByMatch[m.id]?.points ?? 0), 0)

          return (
            <div key={md} style={{ marginBottom: 20 }}>
              {/* Round header */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                <h4 style={{ fontFamily: 'var(--font-heading)', fontWeight: 700, fontSize: 16, color: 'var(--text)' }}>
                  {label}
                </h4>
                {roundPts > 0 && (
                  <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)' }}>
                    +{roundPts} pts
                  </span>
                )}
              </div>

              {/* Column headers */}
              <div style={{
                display: 'grid', gridTemplateColumns: '1fr 60px 60px 50px',
                gap: 8, padding: '3px 14px 6px',
              }}>
                {['Match', 'Result', 'Pick', 'Pts'].map((h, i) => (
                  <span key={h} style={{
                    fontSize: 10, color: 'var(--text-muted)',
                    textTransform: 'uppercase', letterSpacing: '0.06em',
                    textAlign: i === 0 ? 'left' : i === 3 ? 'right' : 'center',
                  }}>
                    {h}
                  </span>
                ))}
              </div>

              {/* Match rows */}
              <div style={{
                background: 'var(--card)', borderRadius: 12,
                border: '1px solid var(--border)', overflow: 'hidden',
              }}>
                {roundMatches.map(m => {
                  const pred      = predByMatch[m.id] ?? null
                  const finished  = isFinished(m.status)
                  const hasPred   = pred !== null
                  const predHome  = hasPred ? pred.homeScore : null
                  const predAway  = hasPred ? pred.awayScore : null
                  const pts       = hasPred ? (pred.points ?? null) : null

                  const correctOutcome = finished && hasPred
                    && predHome !== null && predAway !== null
                    && m.homeScore !== null && m.awayScore !== null
                    && outcome(predHome, predAway) === outcome(m.homeScore, m.awayScore)
                  const exactScore = correctOutcome
                    && predHome === m.homeScore && predAway === m.awayScore

                  return (
                    <div key={m.id} style={{
                      display: 'grid', gridTemplateColumns: '1fr 60px 60px 50px',
                      alignItems: 'center', gap: 8,
                      padding: '10px 14px',
                      borderBottom: '1px solid var(--border)',
                      fontSize: 13,
                    }}>
                      {/* Teams */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                        <img src={m.homeLogo} alt="" style={{ width: 18, height: 18, objectFit: 'contain', flexShrink: 0 }}
                          onError={e => { e.target.style.display = 'none' }} />
                        <img src={m.awayLogo} alt="" style={{ width: 18, height: 18, objectFit: 'contain', flexShrink: 0 }}
                          onError={e => { e.target.style.display = 'none' }} />
                        <div style={{ minWidth: 0 }}>
                          <p style={{ fontWeight: 600, fontSize: 11, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {m.home}
                          </p>
                          <p style={{ fontSize: 10, color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {m.away}
                          </p>
                        </div>
                      </div>

                      {/* Result */}
                      <div style={{ textAlign: 'center' }}>
                        {finished && m.homeScore !== null ? (
                          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 14, color: 'var(--text)' }}>
                            {m.homeScore}–{m.awayScore}
                          </span>
                        ) : (
                          <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>–</span>
                        )}
                      </div>

                      {/* Pick */}
                      <div style={{ textAlign: 'center' }}>
                        {hasPred && predHome !== null && predAway !== null ? (
                          <span style={{
                            fontFamily: 'var(--font-mono)', fontSize: 14,
                            color: exactScore ? 'var(--gold)'
                              : correctOutcome ? 'var(--accent)'
                              : finished ? 'var(--red)'
                              : 'var(--text)',
                          }}>
                            {predHome}–{predAway}
                          </span>
                        ) : (
                          <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>–</span>
                        )}
                      </div>

                      {/* Points */}
                      <div style={{ textAlign: 'right' }}>
                        {pts !== null && finished ? (
                          <span style={{
                            fontSize: 12, fontWeight: 700,
                            color: pts > 0 ? 'var(--accent)' : 'var(--text-muted)',
                          }}>
                            {pts > 0 ? `+${pts}` : '0'}
                          </span>
                        ) : (
                          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>—</span>
                        )}
                        {pred?.isJoker && (
                          <span style={{ fontSize: 10, color: 'var(--gold)', display: 'block' }}>⚡</span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })}

        {/* Predictions loading */}
        {loading && (
          <div style={{ textAlign: 'center', padding: '32px 0' }}>
            <span className="spinner" />
          </div>
        )}

        {/* Empty state */}
        {!loading && roundsWithData.length === 0 && (
          <div style={{
            textAlign: 'center', padding: '40px 24px',
            background: 'var(--card)', borderRadius: 16, border: '1px solid var(--border)',
          }}>
            <p style={{ fontSize: 36, marginBottom: 12 }}>📭</p>
            <p style={{ fontWeight: 600, color: 'var(--text)' }}>No predictions yet</p>
            <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4 }}>
              {isOwnProfile
                ? "You haven't made any predictions yet."
                : 'No completed matches to show yet.'}
            </p>
          </div>
        )}

      </div>
    </div>
  )
}
