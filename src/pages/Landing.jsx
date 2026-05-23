import { useNavigate, Link } from 'react-router-dom'

export default function Landing() {
  const nav = useNavigate()

  return (
    <div className="page fade-in" style={{ gap: 0 }}>
      {/* Background grid pattern */}
      <div style={{
        position: 'fixed', inset: 0, zIndex: 0,
        backgroundImage: `radial-gradient(circle at 50% 0%, rgba(0,230,118,0.07) 0%, transparent 60%),
          repeating-linear-gradient(0deg, transparent, transparent 59px, rgba(26,45,74,0.4) 60px),
          repeating-linear-gradient(90deg, transparent, transparent 59px, rgba(26,45,74,0.4) 60px)`,
        pointerEvents: 'none'
      }} />

      <div style={{ position: 'relative', zIndex: 1, width: '100%', maxWidth: 480, textAlign: 'center' }}>
        {/* Trophy icon */}
        <div style={{ fontSize: 64, marginBottom: 16, filter: 'drop-shadow(0 0 24px rgba(255,214,0,0.5))' }}>
          🏆
        </div>

        <p style={{
          fontFamily: 'var(--font-heading)',
          fontSize: 13,
          letterSpacing: '0.3em',
          color: 'var(--accent)',
          marginBottom: 8,
          textTransform: 'uppercase'
        }}>
          FIFA World Cup 2026
        </p>

        <h1 style={{
          fontFamily: 'var(--font-heading)',
          fontSize: 'clamp(48px, 10vw, 72px)',
          lineHeight: 0.95,
          letterSpacing: '0.03em',
          color: 'var(--text)',
          marginBottom: 8,
        }}>
          Baawa<br />
          <span style={{ color: 'var(--gold)' }}>Predictor</span><br />
          League
        </h1>

        <p style={{
          color: 'var(--text-muted)',
          fontSize: 15,
          lineHeight: 1.6,
          maxWidth: 340,
          margin: '20px auto 40px',
        }}>
          Predict match outcomes, climb the leaderboard,<br />and win the prize pool.
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 300, margin: '0 auto' }}>
          <button className="btn btn-gold" onClick={() => nav('/signup')} style={{ fontSize: 16 }}>
            ⚡ Join the League
          </button>
          <button className="btn btn-secondary" onClick={() => nav('/login')}>
            Sign In
          </button>
          <button className="btn btn-ghost" onClick={() => nav('/admin')} style={{ marginTop: 8 }}>
            Admin →
          </button>
        </div>

        <p style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 40 }}>
          ₹500 entry · Prize pool grows with every player
        </p>

        <div style={{ display: 'flex', gap: 20, justifyContent: 'center', marginTop: 16 }}>
          <Link to="/leaderboard" style={{ fontSize: 13, color: 'var(--text-muted)', textDecoration: 'none' }}>
            📊 Leaderboard
          </Link>
          <Link to="/rules" style={{ fontSize: 13, color: 'var(--text-muted)', textDecoration: 'none' }}>
            📖 Rules
          </Link>
        </div>
      </div>
    </div>
  )
}
