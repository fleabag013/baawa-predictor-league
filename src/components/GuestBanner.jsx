import { Link } from 'react-router-dom'

/**
 * Shown at the top of the two screens a signed-out visitor can reach.
 *
 * It exists to answer the question a stranger actually has — "what am I
 * looking at, and why can't I do anything?" — before they conclude the app is
 * broken. Being explicit that this is a real league with real money in it is
 * the point: the numbers below are not a seeded demo.
 */
export default function GuestBanner() {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
      background: 'var(--clay-bg)', border: '1px solid rgba(56,189,248,0.20)',
      borderRadius: 12, padding: '11px 14px', marginBottom: 16,
    }}>
      <span style={{ fontSize: 12, color: 'var(--text-muted)', flex: 1, minWidth: 180, lineHeight: 1.5 }}>
        You're viewing <strong style={{ color: 'var(--text)', fontWeight: 600 }}>Baawa</strong> as a
        guest — a private Premier League prediction league, live and running.
        Entries are closed, so predictions and chat are members only.
      </span>
      <Link className="nav-btn" to="/login" style={{ fontSize: 12, flexShrink: 0 }}>Sign in</Link>
    </div>
  )
}
