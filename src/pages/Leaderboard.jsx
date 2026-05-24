import { useState, useEffect, useRef } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { collection, getDocs, onSnapshot, query, where } from 'firebase/firestore'
import { db } from '../firebase'
import { useAuth } from '../contexts/AuthContext'
import { filterMatchesByMode } from '../services/matches'

// ── Medal helpers ─────────────────────────────────────────────────────────────

const MEDAL = { 1: '🥇', 2: '🥈', 3: '🥉' }

// ── Prize distribution ────────────────────────────────────────────────────────

const PRIZES = [
  { label: '🥇 1st', pct: 50, color: '#FB923C' },
  { label: '🥈 2nd', pct: 25, color: '#94B8D4' },
  { label: '🥉 3rd', pct: 15, color: '#7FA8C4' },
  { label: '🎭 ???', pct: 10, color: 'var(--text-muted)', mystery: true },
]

// ── Main page ─────────────────────────────────────────────────────────────────

export default function Leaderboard() {
  const nav       = useNavigate()
  const { user }  = useAuth()

  const [rows,        setRows]        = useState([])
  const [loading,     setLoading]     = useState(true)
  const [lastUpdated, setLastUpdated] = useState(null)

  // Mutable refs hold latest snapshot data so the shared recalculate()
  // function always sees the most recent values without stale closures.
  const matchRef = useRef({})   // { [matchId]: matchData }
  const usersRef = useRef([])   // paid users array
  const predRef  = useRef([])   // all predictions array
  const bonusRef = useRef([])   // all bonus predictions array

  useEffect(() => {
    let mounted = true

    // ── Core recalculation ─────────────────────────────────────────────────
    function recalculate() {
      if (!mounted) return
      const users = usersRef.current
      if (!users.length) { setLoading(false); return }

      // Group predictions by userId
      const predByUser = {}
      for (const p of predRef.current) {
        ;(predByUser[p.userId] ??= []).push(p)
      }

      // Group bonus by userId
      const bonusByUser = {}
      for (const b of bonusRef.current) bonusByUser[b.userId] = b

      const entries = users.map(u => {
        const preds    = predByUser[u.id] ?? []
        const bonus    = bonusByUser[u.id] ?? null
        const matchPts = preds.reduce((s, p) => s + (p.points ?? 0), 0)
        const bonusPts = bonus
          ? (bonus.winnerPoints ?? 0) + (bonus.topScorerPoints ?? 0)
          : 0

        // Correct outcome = any prediction that scored > 0
        const correctOutcomes = preds.filter(p => (p.points ?? 0) > 0).length

        // Exact score = prediction scores match actual match scores
        const exactScores = preds.filter(p => {
          const m = matchRef.current[p.matchId]
          return (
            m &&
            m.homeScore !== null && m.awayScore !== null &&
            p.homeScore === m.homeScore && p.awayScore === m.awayScore
          )
        }).length

        return {
          userId: u.id,
          username: u.username,
          tagline: u.tagline ?? null,
          totalPts: matchPts + bonusPts,
          matchPts,
          bonusPts,
          correctOutcomes,
          exactScores,
        }
      })

      // Sort: most points → most exact scores → most correct outcomes
      entries.sort(
        (a, b) =>
          b.totalPts        - a.totalPts        ||
          b.exactScores     - a.exactScores     ||
          b.correctOutcomes - a.correctOutcomes
      )

      setRows(entries.map((e, i) => ({ ...e, rank: i + 1 })))
      setLastUpdated(new Date())
      setLoading(false)
    }

    // ── Load match results once (for exact-score comparisons) ──────────────
    getDocs(collection(db, 'matches'))
      .then(snap => {
        const m = {}
        for (const d of filterMatchesByMode(snap.docs.map(d => ({ id: d.id, ...d.data() })))) {
          m[d.id] = d
        }
        matchRef.current = m
        recalculate()
      })
      .catch(err => { console.error('Leaderboard matches fetch:', err); setLoading(false) })

    // ── Real-time subscriptions ────────────────────────────────────────────
    const u1 = onSnapshot(
      query(collection(db, 'users'), where('paid', '==', true)),
      snap => { usersRef.current = snap.docs.map(d => ({ id: d.id, ...d.data() })); recalculate() },
      err  => console.error('Leaderboard users snapshot:', err)
    )

    const u2 = onSnapshot(
      collection(db, 'predictions'),
      snap => { predRef.current = snap.docs.map(d => ({ id: d.id, ...d.data() })); recalculate() },
      err  => console.error('Leaderboard predictions snapshot:', err)
    )

    const u3 = onSnapshot(
      collection(db, 'bonusPredictions'),
      snap => { bonusRef.current = snap.docs.map(d => ({ id: d.id, ...d.data() })); recalculate() },
      err  => console.error('Leaderboard bonus snapshot:', err)
    )

    return () => { mounted = false; u1(); u2(); u3() }
  }, [])

  // ── Derived prize numbers ─────────────────────────────────────────────────
  const paidCount    = rows.length
  const totalPrize   = paidCount * 500
  const distributable = Math.floor(totalPrize * 0.9)

  return (
    <div
      className="page fade-in"
      style={{ justifyContent: 'flex-start', paddingTop: 32, paddingBottom: 48, alignItems: 'stretch' }}
    >
      <div style={{ width: '100%', maxWidth: 640, margin: '0 auto' }}>

        {/* ── Header ── */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
          <div>
            <p style={{ fontFamily: 'var(--font-heading)', fontSize: 11, letterSpacing: '0.25em', color: 'var(--accent)', marginBottom: 2 }}>
              BPL 2026
            </p>
            <h1 style={{ fontFamily: 'var(--font-heading)', fontSize: 32, color: 'var(--text)' }}>
              Leaderboard
            </h1>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <Link
              to="/rules"
              style={{ fontSize: 13, color: 'var(--text-muted)', textDecoration: 'none', padding: '8px 14px', display: 'inline-flex', alignItems: 'center' }}
            >
              📖 Rules
            </Link>
            <button
              className="btn btn-ghost"
              style={{ width: 'auto', padding: '8px 14px' }}
              onClick={() => nav(user ? '/dashboard' : '/')}
            >
              {user ? '← Dashboard' : '← Home'}
            </button>
          </div>
        </div>

        {/* ── Prize pool banner ── */}
        {!loading && paidCount > 0 && (
          <div style={{
            background: 'linear-gradient(135deg, rgba(56,189,248,0.07) 0%, rgba(14,165,233,0.04) 100%)',
            border: '1px solid rgba(56,189,248,0.20)',
            borderRadius: 16,
            padding: '20px 24px',
            marginBottom: 24,
          }}>
            {/* Pool total + player count */}
            <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: 16 }}>
              <div>
                <p style={{ fontFamily: 'var(--font-mono)', fontSize: 32, color: 'var(--gold)', lineHeight: 1 }}>
                  ₹{distributable.toLocaleString('en-IN')}
                </p>
                <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                  Distributable Prize Pool
                </p>
              </div>
              <div style={{ textAlign: 'right' }}>
                <p style={{ fontFamily: 'var(--font-mono)', fontSize: 22, color: 'var(--accent)', lineHeight: 1 }}>
                  {paidCount}
                </p>
                <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                  player{paidCount !== 1 ? 's' : ''} competing
                </p>
              </div>
            </div>

            {/* Prize distribution grid */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
              {PRIZES.map(p => (
                <div key={p.label} style={{
                  background: 'rgba(0,0,0,0.25)',
                  borderRadius: 10,
                  padding: '10px 6px',
                  textAlign: 'center',
                }}>
                  <p style={{ fontSize: 13, fontWeight: 700, marginBottom: 4, color: 'var(--text)' }}>{p.label}</p>
                  <p style={{ fontFamily: 'var(--font-mono)', fontSize: 18, color: p.color, lineHeight: 1 }}>
                    {p.mystery ? '???' : `₹${Math.floor(distributable * p.pct / 100).toLocaleString('en-IN')}`}
                  </p>
                  <p style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>({p.pct}%)</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── Loading ── */}
        {loading ? (
          <div style={{ textAlign: 'center', padding: 60 }}>
            <span className="spinner" />
            <p style={{ color: 'var(--text-muted)', fontSize: 13, marginTop: 16 }}>Loading leaderboard…</p>
          </div>

        /* ── Empty ── */
        ) : rows.length === 0 ? (
          <div style={{
            textAlign: 'center', padding: '48px 24px',
            background: 'var(--card)', borderRadius: 16, border: '1px solid var(--border)',
          }}>
            <p style={{ fontSize: 32, marginBottom: 12 }}>📭</p>
            <p style={{ fontWeight: 600 }}>No players yet</p>
            <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4 }}>
              The leaderboard will appear once players join and scores are calculated.
            </p>
          </div>

        /* ── Leaderboard table ── */
        ) : (
          <>
            {/* Column headers */}
            <div style={{
              display: 'grid',
              gridTemplateColumns: '44px 1fr 52px 52px 68px',
              gap: 8,
              padding: '4px 14px 8px',
            }}>
              {[
                { label: '#',    align: 'center' },
                { label: 'Player', align: 'left' },
                { label: '✓',    align: 'center', title: 'Correct outcomes' },
                { label: '🎯',   align: 'center', title: 'Exact scorelines' },
                { label: 'Pts',  align: 'right'  },
              ].map(col => (
                <span
                  key={col.label}
                  title={col.title}
                  style={{
                    fontSize: 10, color: 'var(--text-muted)',
                    textTransform: 'uppercase', letterSpacing: '0.06em',
                    textAlign: col.align, cursor: col.title ? 'help' : 'default',
                  }}
                >
                  {col.label}
                </span>
              ))}
            </div>

            {/* Rows */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {rows.map(row => {
                const isMe = row.userId === user?.id
                return (
                  <div
                    key={row.userId}
                    onClick={() => nav(`/player/${row.userId}`, { state: { rank: row.rank, totalPts: row.totalPts, username: row.username, tagline: row.tagline ?? null } })}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '44px 1fr 52px 52px 68px',
                      gap: 8,
                      alignItems: 'center',
                      padding: '13px 14px',
                      borderRadius: 12,
                      cursor: 'pointer',
                      background: isMe
                        ? 'rgba(56,189,248,0.07)'
                        : row.rank <= 3 ? 'rgba(56,189,248,0.04)' : 'var(--card)',
                      border: `1px solid ${
                        isMe ? 'rgba(56,189,248,0.35)' :
                        row.rank === 1 ? 'rgba(251,146,60,0.30)' :
                        'var(--border)'
                      }`,
                      transition: 'background 0.15s, border-color 0.15s',
                    }}
                    onMouseEnter={e => { e.currentTarget.style.background = isMe ? 'rgba(56,189,248,0.12)' : 'var(--card-hover)' }}
                    onMouseLeave={e => { e.currentTarget.style.background = isMe ? 'rgba(56,189,248,0.07)' : row.rank <= 3 ? 'rgba(56,189,248,0.04)' : 'var(--card)' }}
                  >
                    {/* Position */}
                    <div style={{
                      fontFamily: MEDAL[row.rank] ? 'var(--font-body)' : 'var(--font-mono)',
                      fontSize: row.rank <= 3 ? 22 : 16,
                      color: row.rank <= 3 ? 'var(--gold)' : 'var(--text-muted)',
                      textAlign: 'center',
                      lineHeight: 1,
                    }}>
                      {MEDAL[row.rank] ?? row.rank}
                    </div>

                    {/* Username */}
                    <div style={{ minWidth: 0 }}>
                      <p style={{
                        fontWeight: 600,
                        fontSize: 14,
                        color: isMe ? 'var(--accent)' : 'var(--text)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}>
                        {row.username}
                        {isMe && (
                          <span style={{
                            fontSize: 10, color: 'var(--accent)',
                            marginLeft: 6, fontWeight: 400, opacity: 0.8,
                          }}>
                            you
                          </span>
                        )}
                      </p>
                      {row.tagline && (
                        <p style={{
                          fontFamily: 'var(--font-heading)',
                          fontStyle: 'italic',
                          fontSize: 12, color: 'var(--bone)', marginTop: 1,
                          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        }}>
                          {row.tagline}
                        </p>
                      )}
                      {row.bonusPts > 0 && (
                        <p style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 1 }}>
                          incl. +{row.bonusPts} bonus
                        </p>
                      )}
                    </div>

                    {/* Correct outcomes */}
                    <div style={{ textAlign: 'center', fontSize: 13, color: 'var(--text-muted)' }}>
                      {row.correctOutcomes || '–'}
                    </div>

                    {/* Exact scores */}
                    <div style={{ textAlign: 'center', fontSize: 13, color: 'var(--text-muted)' }}>
                      {row.exactScores || '–'}
                    </div>

                    {/* Total points */}
                    <div style={{ textAlign: 'right' }}>
                      <span style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: 22,
                        color: row.rank === 1 ? 'var(--gold)' : isMe ? 'var(--accent)' : 'var(--text)',
                        lineHeight: 1,
                      }}>
                        {row.totalPts}
                      </span>
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Legend */}
            <p style={{ fontSize: 11, color: 'var(--text-muted)', textAlign: 'center', marginTop: 12 }}>
              ✓ correct outcome &nbsp;·&nbsp; 🎯 exact scoreline &nbsp;·&nbsp; tiebreaker: 🎯 then ✓
            </p>

            {/* Last updated */}
            {lastUpdated && (
              <p style={{ fontSize: 11, color: 'var(--text-muted)', textAlign: 'center', marginTop: 6 }}>
                🔴 Live &nbsp;·&nbsp; updated {lastUpdated.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </p>
            )}
          </>
        )}

        {/* Rules link */}
        <div style={{ textAlign: 'center', marginTop: 28 }}>
          <Link to="/rules" style={{ fontSize: 13, color: 'var(--text-muted)', textDecoration: 'none' }}>
            📖 Scoring rules & how it works →
          </Link>
        </div>

      </div>
    </div>
  )
}
