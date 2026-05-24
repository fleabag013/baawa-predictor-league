import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { collection, getDocs, query, where, getDoc, doc, updateDoc } from 'firebase/firestore'
import { db } from '../firebase'
import { useAuth } from '../contexts/AuthContext'
import { getActiveMatchday, MATCHDAY_LABELS, filterMatchesByMode } from '../services/matches'
import { isBonusLocked } from '../services/predictions'
import Logo from '../components/Logo'

const LIVE_FEATURES = [
  { icon: '⚽', label: 'Predictions',       desc: 'Predict scores · joker doubles your points',         route: '/predictions' },
  { icon: '🎁', label: 'Bonus Picks',       desc: 'Pick World Cup winner & top scorer before June 11',  route: '/bonus' },
  { icon: '📊', label: 'Leaderboard',       desc: 'Live standings, prize pool & your current rank',     route: '/leaderboard' },
  { icon: '👁', label: 'View Predictions',  desc: 'See what every player predicted',                    route: '/view-predictions' },
  { icon: '📅', label: 'Matches',           desc: 'All fixtures grouped by matchday & round',           route: '/matches' },
  { icon: '📖', label: 'Rules',             desc: 'Scoring system, jokers, bonus picks & prizes',       route: '/rules' },
]

const COMING_SOON = []

export default function Dashboard() {
  const { user, logout } = useAuth()
  const nav = useNavigate()

  const [dashData, setDashData] = useState(null)

  // ── Tagline state ─────────────────────────────────────────────────────────
  const [tagline,        setTagline]        = useState('')
  const [taglineEditing, setTaglineEditing] = useState(false)
  const [taglineDraft,   setTaglineDraft]   = useState('')
  const taglineRef = useRef(null)
  // Keep a stable ref to draft so the onBlur handler isn't stale
  const taglineDraftRef = useRef('')

  // ── Load tagline ──────────────────────────────────────────────────────────
  useEffect(() => {
    if (!user?.id) return
    getDoc(doc(db, 'users', user.id)).then(snap => {
      if (snap.exists()) setTagline(snap.data().tagline ?? '')
    }).catch(() => {})
  }, [user?.id])

  function startTaglineEdit() {
    setTaglineDraft(tagline)
    taglineDraftRef.current = tagline
    setTaglineEditing(true)
    setTimeout(() => taglineRef.current?.focus(), 0)
  }

  async function handleTaglineBlur() {
    const trimmed = taglineDraftRef.current.trim().slice(0, 60)
    setTaglineEditing(false)
    if (trimmed === tagline) return           // nothing changed
    try {
      await updateDoc(doc(db, 'users', user.id), { tagline: trimmed })
      setTagline(trimmed)
    } catch (err) {
      console.error('Tagline save error:', err)
    }
  }

  // ── Load dashboard stats ──────────────────────────────────────────────────
  useEffect(() => {
    if (!user?.id) return

    async function load() {
      try {
        const [predSnap, bonusDoc, matchSnap] = await Promise.all([
          getDocs(query(collection(db, 'predictions'), where('userId', '==', user.id))),
          getDoc(doc(db, 'bonusPredictions', user.id)),
          getDocs(collection(db, 'matches')),
        ])

        // Points totals
        const preds    = predSnap.docs.map(d => d.data())
        const matchPts = preds.reduce((s, p) => s + (p.points ?? 0), 0)
        const bonus    = bonusDoc.exists() ? bonusDoc.data() : null
        const bonusPts = bonus ? (bonus.winnerPoints ?? 0) + (bonus.topScorerPoints ?? 0) : 0

        // Active round + remaining predictions
        const allMatches  = filterMatchesByMode(matchSnap.docs.map(d => ({ id: d.id, ...d.data() })))
        const active      = getActiveMatchday(allMatches)
        const predMatchIds = new Set(preds.map(p => p.matchId))

        let remaining = null
        let jokerMatchName = null

        if (active) {
          const activeMatches = allMatches.filter(m => m.matchday === active)
          const notSubmitted  = activeMatches.filter(m => !predMatchIds.has(m.id)).length
          remaining = { total: activeMatches.length, not: notSubmitted }

          // Check joker for active round
          const jokerDoc = await getDoc(doc(db, 'jokers', `${user.id}_${active}`))
          if (jokerDoc.exists()) {
            const jMatchId = jokerDoc.data().matchId
            const jMatch   = allMatches.find(m => m.id === jMatchId)
            jokerMatchName = jMatch ? `${jMatch.home} vs ${jMatch.away}` : null
          }
        }

        setDashData({
          totalPts:      matchPts + bonusPts,
          hasPoints:     matchPts > 0 || bonusPts > 0,
          remaining,
          activeRound:   active,
          activeLabel:   MATCHDAY_LABELS[active] ?? active,
          jokerMatchName,
          bonusSaved:    !!bonus,
        })
      } catch (err) {
        console.error('Dashboard load error:', err)
      }
    }

    load()
  }, [user?.id])

  function handleLogout() {
    logout()
    nav('/')
  }

  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingTop: 40 }}>
      <div style={{ width: '100%', maxWidth: 520 }}>

        {/* Top bar */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 32 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Logo variant="icon" height={46} style={{ display: 'block' }} />
            <div style={{ width: 1, height: 28, background: 'var(--border)', margin: '0 4px' }} />
            <h1 style={{ fontFamily: 'var(--font-heading)', fontSize: 28, fontWeight: 700, color: 'var(--text)', lineHeight: 1, letterSpacing: '0.01em' }}>
              Dashboard
            </h1>
          </div>
          <button className="btn btn-ghost" style={{ width: 'auto', padding: '8px 14px' }} onClick={handleLogout}>
            Sign out
          </button>
        </div>

        {/* Welcome card */}
        <div className="card" style={{ marginBottom: 16, position: 'relative', overflow: 'hidden' }}>
          {/* Glow */}
          <div style={{
            position: 'absolute', top: -40, right: -40,
            width: 180, height: 180,
            background: 'radial-gradient(circle, rgba(56,189,248,0.10) 0%, transparent 70%)',
            pointerEvents: 'none',
          }} />
          <div style={{ position: 'relative' }}>
            <p style={{ color: 'var(--text-muted)', fontSize: 14, marginBottom: 4 }}>Welcome back,</p>
            <h2 style={{ fontFamily: 'var(--font-heading)', fontSize: 42, color: 'var(--accent)', letterSpacing: '0.02em' }}>
              {user?.username}
            </h2>

            {/* Tagline — inline edit on click */}
            {taglineEditing ? (
              <div style={{ marginTop: 6 }}>
                <input
                  ref={taglineRef}
                  value={taglineDraft}
                  onChange={e => {
                    const v = e.target.value.slice(0, 60)
                    setTaglineDraft(v)
                    taglineDraftRef.current = v
                  }}
                  onBlur={handleTaglineBlur}
                  placeholder="say something…"
                  style={{
                    background: 'transparent',
                    border: 'none',
                    borderBottom: '1px solid var(--forest-edge)',
                    outline: 'none',
                    fontFamily: 'var(--font-heading)',
                    fontStyle: 'italic',
                    fontSize: 18,
                    color: 'var(--bone)',
                    width: '100%',
                    padding: '2px 0',
                    letterSpacing: '0.01em',
                  }}
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 3 }}>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: taglineDraft.length >= 50 ? 'var(--accent)' : 'var(--text-muted)' }}>
                    {taglineDraft.length}/60
                  </span>
                </div>
              </div>
            ) : (
              <p
                onClick={startTaglineEdit}
                title="Click to edit your tagline"
                style={{
                  fontFamily:  'var(--font-heading)',
                  fontStyle:   'italic',
                  fontSize:    18,
                  color:       tagline ? 'var(--bone)' : 'var(--text-muted)',
                  opacity:     tagline ? 1 : 0.55,
                  marginTop:   6,
                  cursor:      'text',
                  userSelect:  'none',
                  letterSpacing: '0.01em',
                }}
              >
                {tagline || '"say something…"'}
              </p>
            )}

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12 }}>
              <span className="badge badge-paid">✓ Paid</span>
              <span style={{ color: 'var(--text-muted)', fontSize: 13 }}>You're in the league!</span>
            </div>
          </div>
        </div>

        {/* Stats cards */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 16 }}>
          {/* Total Points — tappable → /points-history */}
          <div
            onClick={() => nav('/points-history')}
            style={{
              background: 'var(--card)', border: '1px solid var(--border)',
              borderRadius: 12, padding: '14px 16px', textAlign: 'center',
              cursor: 'pointer', transition: 'border-color 0.18s, transform 0.18s',
            }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--accent)'; e.currentTarget.style.transform = 'translateY(-1px)' }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; e.currentTarget.style.transform = 'none' }}
          >
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 36, color: 'var(--gold)', lineHeight: 1 }}>
              {dashData ? dashData.totalPts : '—'}
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              Total Points
            </div>
            {dashData && !dashData.hasPoints && (
              <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>not scored yet</div>
            )}
          </div>

          {/* Picks Remaining — tappable → /picks-left */}
          <div
            onClick={() => nav('/picks-left')}
            style={{
              background: 'var(--card)', border: '1px solid var(--border)',
              borderRadius: 12, padding: '14px 16px', textAlign: 'center',
              cursor: 'pointer', transition: 'border-color 0.18s, transform 0.18s',
            }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--accent)'; e.currentTarget.style.transform = 'translateY(-1px)' }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; e.currentTarget.style.transform = 'none' }}
          >
            {dashData?.remaining ? (
              <>
                <div style={{
                  fontFamily: 'var(--font-mono)', fontSize: 36, lineHeight: 1,
                  color: dashData.remaining.not > 0 ? 'var(--gold)' : 'var(--accent)',
                }}>
                  {dashData.remaining.not}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  {dashData.remaining.not > 0 ? 'Picks Left' : 'All Submitted!'}
                </div>
                <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>
                  {dashData.remaining.total - dashData.remaining.not}/{dashData.remaining.total} this round
                </div>
              </>
            ) : (
              <>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 36, color: 'var(--text-muted)', lineHeight: 1 }}>—</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  Picks Remaining
                </div>
              </>
            )}
          </div>
        </div>

        {/* Reminders */}
        {dashData && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
            {/* Joker reminder — only when there's an active round */}
            {dashData.activeRound && (
              <div style={{
                background: 'rgba(212,147,74,0.05)',
                border: `1px solid ${dashData.jokerMatchName ? 'rgba(212,147,74,0.35)' : 'rgba(212,147,74,0.12)'}`,
                borderRadius: 10, padding: '10px 14px',
                display: 'flex', alignItems: 'center', gap: 8,
              }}>
                <span>⚡</span>
                <span style={{ fontSize: 13, color: dashData.jokerMatchName ? 'var(--gold)' : 'var(--text-muted)' }}>
                  {dashData.jokerMatchName
                    ? `Joker placed on ${dashData.jokerMatchName}`
                    : `Don't forget your Joker for ${dashData.activeLabel ?? 'this round'}!`}
                </span>
              </div>
            )}

            {/* Bonus reminder — always shown */}
            <div style={{
              background: dashData.bonusSaved ? 'rgba(196,122,58,0.04)' : 'rgba(212,147,74,0.04)',
              border: `1px solid ${dashData.bonusSaved ? 'rgba(196,122,58,0.2)' : 'rgba(212,147,74,0.12)'}`,
              borderRadius: 10, padding: '10px 14px',
              display: 'flex', alignItems: 'center', gap: 8,
            }}>
              <span>🏆</span>
              <span style={{ fontSize: 13, color: dashData.bonusSaved ? 'var(--accent)' : 'var(--text-muted)' }}>
                {dashData.bonusSaved
                  ? 'Bonus predictions submitted ✅'
                  : isBonusLocked()
                  ? 'Bonus predictions are now locked'
                  : 'Submit your bonus picks before June 11'}
              </span>
            </div>
          </div>
        )}

        {/* Tournament info banner */}
        <div style={{
          background: 'rgba(196,122,58,0.05)',
          border: '1px solid rgba(196,122,58,0.15)',
          borderRadius: 12,
          padding: '14px 18px',
          marginBottom: 20,
          display: 'flex',
          alignItems: 'center',
          gap: 10,
        }}>
          <span style={{ fontSize: 20 }}>⚽</span>
          <div>
            <p style={{ fontWeight: 600, fontSize: 14, color: 'var(--accent)' }}>FIFA World Cup 2026</p>
            <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
              Bonus picks lock June 11 · Predictions lock 60 min before each kick-off
            </p>
          </div>
        </div>

        {/* Live feature cards */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 10 }}>
          {LIVE_FEATURES.map((f, i) => (
            <button
              key={i}
              onClick={() => nav(f.route)}
              style={{
                background: 'var(--card)', border: '1px solid rgba(196,122,58,0.3)',
                borderRadius: 12, padding: '14px 18px',
                display: 'flex', alignItems: 'center', gap: 14,
                cursor: 'pointer', width: '100%', textAlign: 'left',
                transition: 'border-color 0.18s, transform 0.18s',
              }}
              onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--accent)'; e.currentTarget.style.transform = 'translateY(-1px)' }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = 'rgba(196,122,58,0.3)'; e.currentTarget.style.transform = 'none' }}
            >
              <span style={{ fontSize: 24, minWidth: 32, textAlign: 'center' }}>{f.icon}</span>
              <div>
                <p style={{ fontWeight: 600, fontSize: 14, color: 'var(--text)' }}>{f.label}</p>
                <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{f.desc}</p>
              </div>
              <span style={{ marginLeft: 'auto', color: 'var(--accent)', fontSize: 16 }}>→</span>
            </button>
          ))}
        </div>


        <p style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: 12, marginTop: 32 }}>
          BPL 2026 · Baawa Predictor League
        </p>
      </div>
    </div>
  )
}
