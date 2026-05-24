import { useNavigate, Link } from 'react-router-dom'
import Logo from '../components/Logo'
import MountainRidge from '../components/MountainRidge'

export default function Landing() {
  const nav = useNavigate()

  return (
    <div className="page fade-in" style={{ gap: 0, justifyContent: 'center', minHeight: '100vh', overflow: 'hidden' }}>

      {/* ── Fixed background layers ── */}
      <div style={{ position: 'fixed', inset: 0, zIndex: 0, pointerEvents: 'none' }}>
        {/* Subtle clay radial from top */}
        <div style={{
          position: 'absolute', inset: 0,
          background: 'radial-gradient(ellipse 80% 50% at 50% -10%, rgba(196,122,58,0.10) 0%, transparent 70%)',
        }} />
        {/* Mountain ridge — pinned to bottom */}
        <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0 }}>
          <MountainRidge height={180} opacity={0.85} />
        </div>
      </div>

      {/* ── Content ── */}
      <div style={{
        position: 'relative', zIndex: 1,
        width: '100%', maxWidth: 480,
        textAlign: 'center',
        padding: '48px 24px 120px',
      }}>

        {/* Hero logo */}
        <div style={{ marginBottom: 32 }}>
          <Logo variant="full" height={140} style={{ margin: '0 auto' }} />
        </div>

        {/* Kicker */}
        <p className="kicker" style={{ marginBottom: 20 }}>
          FIFA World Cup 2026
        </p>

        {/* Tagline */}
        <p style={{
          fontFamily: 'var(--font-body)',
          fontSize: 16,
          lineHeight: 1.65,
          color: 'var(--text-muted)',
          maxWidth: 320,
          margin: '0 auto 40px',
        }}>
          Make the call.&ensp;Mark the table.<br />See you at the summit.
        </p>

        {/* CTA buttons */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 300, margin: '0 auto' }}>
          <button
            className="btn btn-gold"
            onClick={() => nav('/signup')}
            style={{ fontSize: 16 }}
          >
            Join the League
          </button>
          <button className="btn btn-secondary" onClick={() => nav('/login')}>
            Sign In
          </button>
          <button
            className="btn btn-ghost"
            onClick={() => nav('/admin')}
            style={{ marginTop: 4, fontSize: 12 }}
          >
            Admin →
          </button>
        </div>

        {/* Entry / prize line */}
        <p style={{
          fontFamily: 'var(--font-body)',
          fontSize: 12,
          color: 'var(--text-muted)',
          marginTop: 36,
          letterSpacing: '0.04em',
        }}>
          ₹500 entry &nbsp;·&nbsp; Prize pool grows with every player
        </p>

        {/* Nav links */}
        <div style={{
          display: 'flex', gap: 28, justifyContent: 'center',
          marginTop: 20,
        }}>
          <Link
            to="/leaderboard"
            style={{
              fontFamily: 'var(--font-body)',
              fontSize: 11,
              letterSpacing: '0.22em',
              textTransform: 'uppercase',
              color: 'var(--text-muted)',
              textDecoration: 'none',
              transition: 'color 0.18s',
            }}
            onMouseEnter={e => e.target.style.color = 'var(--clay)'}
            onMouseLeave={e => e.target.style.color = 'var(--text-muted)'}
          >
            Leaderboard
          </Link>
          <Link
            to="/rules"
            style={{
              fontFamily: 'var(--font-body)',
              fontSize: 11,
              letterSpacing: '0.22em',
              textTransform: 'uppercase',
              color: 'var(--text-muted)',
              textDecoration: 'none',
              transition: 'color 0.18s',
            }}
            onMouseEnter={e => e.target.style.color = 'var(--clay)'}
            onMouseLeave={e => e.target.style.color = 'var(--text-muted)'}
          >
            Rules
          </Link>
        </div>
      </div>
    </div>
  )
}
