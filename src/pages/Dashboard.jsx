import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'

const LIVE_FEATURES = [
  { icon: '⚽', label: 'Predictions',       desc: 'Predict scores · joker doubles your points',         route: '/predictions' },
  { icon: '🎁', label: 'Bonus Picks',       desc: 'Pick World Cup winner & top scorer before June 11',  route: '/bonus' },
  { icon: '👁', label: 'View Predictions',  desc: 'See what every player predicted',                    route: '/view-predictions' },
  { icon: '📅', label: 'Matches',           desc: 'All fixtures grouped by matchday & round',           route: '/matches' },
]

const COMING_SOON = [
  { icon: '📊', label: 'Leaderboard', desc: 'Full standings with points breakdown — coming soon' },
]

export default function Dashboard() {
  const { user, logout } = useAuth()
  const nav = useNavigate()

  function handleLogout() {
    logout()
    nav('/')
  }

  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingTop: 40 }}>
      <div style={{ width: '100%', maxWidth: 520 }}>

        {/* Top bar */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 32 }}>
          <div>
            <p style={{ fontFamily: 'var(--font-heading)', fontSize: 11, letterSpacing: '0.25em', color: 'var(--accent)', marginBottom: 2 }}>
              WCPL 2026
            </p>
            <h1 style={{ fontFamily: 'var(--font-heading)', fontSize: 28, color: 'var(--text)' }}>
              Dashboard
            </h1>
          </div>
          <button className="btn btn-ghost" style={{ width: 'auto', padding: '8px 14px' }} onClick={handleLogout}>
            Sign out
          </button>
        </div>

        {/* Welcome card */}
        <div className="card" style={{ marginBottom: 20, position: 'relative', overflow: 'hidden' }}>
          {/* Glow */}
          <div style={{
            position: 'absolute', top: -40, right: -40,
            width: 180, height: 180,
            background: 'radial-gradient(circle, rgba(0,230,118,0.12) 0%, transparent 70%)',
            pointerEvents: 'none',
          }} />
          <div style={{ position: 'relative' }}>
            <p style={{ color: 'var(--text-muted)', fontSize: 14, marginBottom: 4 }}>Welcome back,</p>
            <h2 style={{ fontFamily: 'var(--font-heading)', fontSize: 42, color: 'var(--accent)', letterSpacing: '0.02em' }}>
              {user?.username}
            </h2>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12 }}>
              <span className="badge badge-paid">✓ Paid</span>
              <span style={{ color: 'var(--text-muted)', fontSize: 13 }}>You're in the league!</span>
            </div>
          </div>
        </div>

        {/* Tournament info banner */}
        <div style={{
          background: 'rgba(0,230,118,0.05)',
          border: '1px solid rgba(0,230,118,0.15)',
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
                background: 'var(--card)', border: '1px solid rgba(0,230,118,0.3)',
                borderRadius: 12, padding: '14px 18px',
                display: 'flex', alignItems: 'center', gap: 14,
                cursor: 'pointer', width: '100%', textAlign: 'left',
                transition: 'border-color 0.18s, transform 0.18s',
              }}
              onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--accent)'; e.currentTarget.style.transform = 'translateY(-1px)' }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = 'rgba(0,230,118,0.3)'; e.currentTarget.style.transform = 'none' }}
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

        {/* Coming soon cards */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {COMING_SOON.map((f, i) => (
            <div key={i} style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
              borderRadius: 12,
              padding: '14px 18px',
              display: 'flex',
              alignItems: 'center',
              gap: 14,
              opacity: 0.7,
            }}>
              <span style={{ fontSize: 24, minWidth: 32, textAlign: 'center' }}>{f.icon}</span>
              <div>
                <p style={{ fontWeight: 600, fontSize: 14 }}>{f.label}</p>
                <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{f.desc}</p>
              </div>
              <span style={{
                marginLeft: 'auto',
                fontSize: 11,
                color: 'var(--text-muted)',
                border: '1px solid var(--border)',
                padding: '3px 8px',
                borderRadius: 20,
                whiteSpace: 'nowrap',
              }}>
                Coming soon
              </span>
            </div>
          ))}
        </div>

        <p style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: 12, marginTop: 32 }}>
          WCPL 2026 · World Cup Predictors League
        </p>
      </div>
    </div>
  )
}
