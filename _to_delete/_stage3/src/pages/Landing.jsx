import { useEffect, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import BaawaLogo from '../components/BaawaLogo'
import MountainRidge from '../components/MountainRidge'

/** Public front door. Anyone already signed in goes straight to the dashboard. */
export default function Landing() {
  const { session, loading } = useAuth()
  const [show, setShow] = useState(false)
  useEffect(() => { const t = setTimeout(() => setShow(true), 60); return () => clearTimeout(t) }, [])

  if (loading) return <div className="page" />
  if (session) return <Navigate to="/dashboard" replace />

  return (
    <div className="page fade-in" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
      <div style={{ width: '100%', maxWidth: 380, opacity: show ? 1 : 0, transition: 'opacity .5s' }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 8 }}><BaawaLogo /></div>

        <p style={{
          fontFamily: "'Instrument Serif', serif", fontStyle: 'italic',
          fontSize: 19, color: 'var(--bone)', margin: '20px 0 6px',
        }}>
          Premier League 2026-27
        </p>
        <p style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.6, margin: '0 0 28px' }}>
          Six short leagues, break to break. Predict every score, play one joker and
          one wildcard a week, and settle it among friends.
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 24 }}>
          <Link className="btn btn-primary" to="/signup">Create an account</Link>
          <Link className="nav-btn" to="/login" style={{ textAlign: 'center' }}>I already have one</Link>
        </div>

        <div style={{ display: 'flex', justifyContent: 'center', gap: 18, fontSize: 11, color: 'var(--text-muted)', marginBottom: 28 }}>
          <span>Outcome · 3</span><span>Exact · 5</span><span>⚡ ×2</span><span>🛡 floors at 2</span>
        </div>

        <MountainRidge />
        <p style={{ fontFamily: "'Instrument Serif', serif", fontStyle: 'italic', fontSize: 15, color: 'var(--accent)', marginTop: 14 }}>
          See you at the summit.
        </p>
        <Link to="/rules" style={{ fontSize: 12, color: 'var(--text-muted)', display: 'block', marginTop: 16 }}>
          📖 Read the rules first →
        </Link>
      </div>
    </div>
  )
}
