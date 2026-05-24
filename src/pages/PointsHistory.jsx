import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { collection, getDocs, query, where, getDoc, doc } from 'firebase/firestore'
import { db } from '../firebase'
import { useAuth } from '../contexts/AuthContext'
import {
  MATCHDAY_ORDER,
  MATCHDAY_LABELS,
  isFinished,
  formatKickoff,
} from '../services/matches'
import { STAGE_POINTS, BONUS_WINNER_PTS, BONUS_TOP_SCORER_PTS } from '../services/predictions'

// ── Small helpers ─────────────────────────────────────────────────────────────

function outcomeLabel(h, a) {
  if (h == null || a == null) return null
  if (h > a) return 'Home Win'
  if (a > h) return 'Away Win'
  return 'Draw'
}

function ScoreBadge({ h, a, color }) {
  if (h == null || a == null) return <span style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', fontSize: 14 }}>— : —</span>
  return (
    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 16, fontWeight: 600, color: color ?? 'var(--text)' }}>
      {h} : {a}
    </span>
  )
}

function PointsPill({ pts, joker }) {
  if (pts == null) return <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>pending</span>
  return (
    <span style={{
      fontFamily: 'var(--font-mono)',
      fontSize: 15,
      fontWeight: 700,
      color: pts > 0 ? 'var(--accent)' : 'var(--text-muted)',
    }}>
      {joker ? `${pts / 2}×2=` : ''}
      {pts} <span style={{ fontFamily: 'var(--font-body)', fontWeight: 400, fontSize: 11, color: 'var(--text-muted)' }}>pts</span>
      {joker && <span style={{ marginLeft: 4, fontSize: 11 }}>⚡</span>}
    </span>
  )
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function PointsHistory() {
  const { user } = useAuth()
  const nav = useNavigate()

  const [loading, setLoading] = useState(true)
  const [rounds, setRounds]   = useState([])   // [{ matchday, label, matches, roundPts }]
  const [bonus, setBonus]     = useState(null)
  const [totalPts, setTotalPts] = useState(0)

  useEffect(() => {
    if (!user?.id) return

    async function load() {
      try {
        // Fetch in parallel
        const [predSnap, matchSnap, bonusDoc, jokerSnap] = await Promise.all([
          getDocs(query(collection(db, 'predictions'), where('userId', '==', user.id))),
          getDocs(collection(db, 'matches')),
          getDoc(doc(db, 'bonusPredictions', user.id)),
          getDocs(query(collection(db, 'jokers'), where('userId', '==', user.id))),
        ])

        const allMatches = matchSnap.docs.map(d => ({ id: d.id, ...d.data() }))
        const predMap    = {}
        for (const d of predSnap.docs) {
          const data = d.data()
          predMap[data.matchId] = { id: d.id, ...data }
        }

        // Build jokerMatchId map: round → matchId
        const jokerByRound = {}
        for (const d of jokerSnap.docs) {
          const data = d.data()
          jokerByRound[data.round] = data.matchId
        }

        // Group matches by matchday, in canonical order
        const grouped = {}
        for (const m of allMatches) {
          if (!grouped[m.matchday]) grouped[m.matchday] = []
          grouped[m.matchday].push(m)
        }
        for (const key of Object.keys(grouped)) {
          grouped[key].sort((a, b) => {
            const at = a.kickoff?.toMillis ? a.kickoff.toMillis() : 0
            const bt = b.kickoff?.toMillis ? b.kickoff.toMillis() : 0
            return at - bt
          })
        }

        let runningTotal = 0
        const roundsList = []

        for (const md of MATCHDAY_ORDER) {
          const matches = grouped[md]
          if (!matches) continue

          // Only show rounds where user has at least one prediction
          const matchesWithPreds = matches.filter(m => predMap[m.id])
          if (!matchesWithPreds.length) continue

          let roundPts = 0
          const rows = matchesWithPreds.map(m => {
            const pred    = predMap[m.id]
            const jokerMatchId = jokerByRound[md]
            const isJoker = jokerMatchId === m.id || pred.isJoker === true
            const pts     = pred.points ?? null
            if (pts != null) roundPts += pts

            const isExact = (
              m.homeScore != null && m.awayScore != null &&
              pred.homeScore === m.homeScore && pred.awayScore === m.awayScore
            )
            const done = isFinished(m.status)

            return { match: m, pred, isJoker, pts, isExact, done }
          })

          runningTotal += roundPts
          roundsList.push({
            matchday: md,
            label:    MATCHDAY_LABELS[md] ?? md,
            rows,
            roundPts,
            running: runningTotal,
          })
        }

        // Bonus
        let bonusData = null
        let bonusPts  = 0
        if (bonusDoc.exists()) {
          const b = bonusDoc.data()
          bonusPts = (b.winnerPoints ?? 0) + (b.topScorerPoints ?? 0)
          runningTotal += bonusPts
          bonusData = b
        }

        setRounds(roundsList)
        setBonus(bonusData)
        setTotalPts(runningTotal)
      } catch (err) {
        console.error('PointsHistory load error:', err)
      } finally {
        setLoading(false)
      }
    }

    load()
  }, [user?.id])

  const bonusPts = bonus ? ((bonus.winnerPoints ?? 0) + (bonus.topScorerPoints ?? 0)) : 0

  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingTop: 32, paddingBottom: 56, alignItems: 'stretch' }}>
      <div style={{ width: '100%', maxWidth: 560, margin: '0 auto' }}>

        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
          <div>
            <p className="kicker" style={{ marginBottom: 4, color: 'var(--accent)' }}>BPL 2026</p>
            <h1 style={{ fontFamily: 'var(--font-heading)', fontSize: 30, color: 'var(--text)' }}>
              Points History
            </h1>
          </div>
          <button className="btn btn-ghost" style={{ width: 'auto', padding: '8px 14px' }} onClick={() => nav('/dashboard')}>
            ← Dashboard
          </button>
        </div>

        {/* Total banner */}
        <div style={{
          background: 'rgba(212,147,74,0.06)',
          border: '1px solid rgba(212,147,74,0.22)',
          borderRadius: 14,
          padding: '18px 22px',
          marginBottom: 28,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}>
          <div>
            <p className="kicker" style={{ marginBottom: 4 }}>Total Points</p>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 44, color: 'var(--gold)', lineHeight: 1 }}>
              {loading ? '—' : totalPts}
            </span>
          </div>
          <div style={{ textAlign: 'right' }}>
            <p className="kicker" style={{ marginBottom: 4 }}>Bonus</p>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 24, color: bonusPts > 0 ? 'var(--accent)' : 'var(--text-muted)', lineHeight: 1 }}>
              {loading ? '—' : `+${bonusPts}`}
            </span>
          </div>
        </div>

        {/* Loading */}
        {loading && (
          <div style={{ textAlign: 'center', padding: 60 }}>
            <span className="spinner" />
            <p style={{ color: 'var(--text-muted)', fontSize: 13, marginTop: 16 }}>Loading history…</p>
          </div>
        )}

        {/* Empty */}
        {!loading && rounds.length === 0 && !bonus && (
          <div style={{
            textAlign: 'center', padding: '48px 24px',
            background: 'var(--card)', borderRadius: 16, border: '1px solid var(--border)',
          }}>
            <p style={{ fontSize: 32, marginBottom: 12 }}>📋</p>
            <p style={{ fontWeight: 600 }}>No predictions yet</p>
            <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 6 }}>
              Make predictions on the Predictions page to see your history here.
            </p>
          </div>
        )}

        {/* Rounds */}
        {!loading && rounds.map(round => (
          <div key={round.matchday} style={{ marginBottom: 28 }}>

            {/* Round header */}
            <div style={{
              display: 'flex', alignItems: 'baseline', justifyContent: 'space-between',
              marginBottom: 10, paddingBottom: 8,
              borderBottom: '1px solid var(--border)',
            }}>
              <h2 style={{ fontFamily: 'var(--font-heading)', fontSize: 20, color: 'var(--text)' }}>
                {round.label}
              </h2>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 18, color: 'var(--accent)', fontWeight: 700 }}>
                  {round.roundPts}
                </span>
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>pts</span>
                <span style={{ fontSize: 11, color: 'var(--text-muted)', marginLeft: 4 }}>
                  · running {round.running}
                </span>
              </div>
            </div>

            {/* Match rows */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {round.rows.map(({ match: m, pred, isJoker, pts, isExact, done }) => (
                <div
                  key={m.id}
                  style={{
                    background: 'var(--card)',
                    border: `1px solid ${isJoker ? 'rgba(212,147,74,0.35)' : isExact ? 'rgba(196,122,58,0.3)' : 'var(--border)'}`,
                    borderRadius: 10,
                    padding: '12px 14px',
                  }}
                >
                  {/* Top row: teams */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                    <span style={{ flex: 1, fontSize: 13, fontWeight: 600, color: 'var(--text)', textAlign: 'right' }}>
                      {m.home}
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)', minWidth: 24, textAlign: 'center' }}>vs</span>
                    <span style={{ flex: 1, fontSize: 13, fontWeight: 600, color: 'var(--text)', textAlign: 'left' }}>
                      {m.away}
                    </span>
                  </div>

                  {/* Score row */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, alignItems: 'center' }}>
                    {/* Actual */}
                    <div style={{ textAlign: 'center' }}>
                      <p className="kicker" style={{ marginBottom: 4 }}>Result</p>
                      <ScoreBadge h={m.homeScore} a={m.awayScore} color={done ? 'var(--text)' : 'var(--text-muted)'} />
                    </div>
                    {/* Prediction */}
                    <div style={{ textAlign: 'center' }}>
                      <p className="kicker" style={{ marginBottom: 4 }}>My pick</p>
                      <ScoreBadge h={pred.homeScore} a={pred.awayScore} color='var(--accent)' />
                    </div>
                    {/* Points */}
                    <div style={{ textAlign: 'center' }}>
                      <p className="kicker" style={{ marginBottom: 4 }}>Points</p>
                      {done
                        ? <PointsPill pts={pts} joker={isJoker} />
                        : <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>not played</span>
                      }
                    </div>
                  </div>

                  {/* Exact score badge */}
                  {isExact && done && (
                    <div style={{ marginTop: 8, textAlign: 'center' }}>
                      <span style={{
                        fontSize: 10, fontWeight: 700, color: 'var(--accent)',
                        letterSpacing: '0.08em', textTransform: 'uppercase',
                      }}>
                        🎯 Exact score +2 pts
                      </span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))}

        {/* Bonus section */}
        {!loading && bonus && (
          <div style={{ marginBottom: 24 }}>
            <div style={{
              display: 'flex', alignItems: 'baseline', justifyContent: 'space-between',
              marginBottom: 10, paddingBottom: 8,
              borderBottom: '1px solid var(--border)',
            }}>
              <h2 style={{ fontFamily: 'var(--font-heading)', fontSize: 20, color: 'var(--text)' }}>
                Bonus Picks
              </h2>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 18, color: 'var(--accent)', fontWeight: 700 }}>
                  {bonusPts}
                </span>
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>pts</span>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {/* World Cup winner */}
              <div style={{
                background: 'var(--card)', border: '1px solid var(--border)',
                borderRadius: 10, padding: '12px 14px',
                display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, alignItems: 'center',
              }}>
                <div style={{ textAlign: 'center' }}>
                  <p className="kicker" style={{ marginBottom: 4 }}>Category</p>
                  <p style={{ fontSize: 13, color: 'var(--text)' }}>🏆 WC Winner</p>
                </div>
                <div style={{ textAlign: 'center' }}>
                  <p className="kicker" style={{ marginBottom: 4 }}>My pick</p>
                  <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--accent)' }}>{bonus.worldCupWinner || '—'}</p>
                </div>
                <div style={{ textAlign: 'center' }}>
                  <p className="kicker" style={{ marginBottom: 4 }}>Points</p>
                  {bonus.winnerPoints != null
                    ? <PointsPill pts={bonus.winnerPoints} />
                    : <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>pending</span>
                  }
                </div>
              </div>

              {/* Top scorer */}
              <div style={{
                background: 'var(--card)', border: '1px solid var(--border)',
                borderRadius: 10, padding: '12px 14px',
                display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, alignItems: 'center',
              }}>
                <div style={{ textAlign: 'center' }}>
                  <p className="kicker" style={{ marginBottom: 4 }}>Category</p>
                  <p style={{ fontSize: 13, color: 'var(--text)' }}>⚽ Top Scorer</p>
                </div>
                <div style={{ textAlign: 'center' }}>
                  <p className="kicker" style={{ marginBottom: 4 }}>My pick</p>
                  <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--accent)' }}>{bonus.topScorer || '—'}</p>
                </div>
                <div style={{ textAlign: 'center' }}>
                  <p className="kicker" style={{ marginBottom: 4 }}>Points</p>
                  {bonus.topScorerPoints != null
                    ? <PointsPill pts={bonus.topScorerPoints} />
                    : <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>pending</span>
                  }
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Footer note */}
        {!loading && rounds.length > 0 && (
          <p style={{ fontSize: 11, color: 'var(--text-muted)', textAlign: 'center', marginTop: 8 }}>
            ⚡ joker doubles your points &nbsp;·&nbsp; 🎯 exact score adds 2 pts
          </p>
        )}
      </div>
    </div>
  )
}
