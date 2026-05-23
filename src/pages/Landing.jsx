import { useNavigate, Link } from 'react-router-dom'
import BaawaLogo from '../components/BaawaLogo'

export default function Landing() {
  const nav = useNavigate()

  return (
    <div className="page fade-in" style={{ gap: 0 }}>
      {/* Background — subtle mountain-ridge tinted gradient */}
      <div style={{
        position: 'fixed', inset: 0, zIndex: 0,
        backgroundImage: `radial-gradient(circle at 50% 0%, rgba(196,122,58,0.06) 0%, transparent 60%),
          repeating-linear-gradient(0deg, transparent, transparent 59px, rgba(42,58,46,0.25) 60px),
          repeating-linear-gradient(90deg, transparent, transparent 59px, rgba(42,58,46,0.25) 60px)`,
        pointerEvents: 'none'
      }} />

      <div style={{ position: 'relative', zIndex: 1, width: '100%', maxWidth: 480, textAlign: 'center' }}>

        {/* Brand mark — hero size */}
        <div style={{ marginBottom: 28 }}>
          <BaawaLogo height={130} style={{ margin: '0 auto' }} />
        </div>

        <p style={{
          fontFamily: 'var(--font-body)',
          fontSize: 11,
          letterSpacing: '0.32em',
          color: 'var(--text-muted)',
          marginBottom: 8,
          textTransform: 'uppercase'
        }}>
          FIFA World Cup 2026
        </p>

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
