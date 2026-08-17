import { Navigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'

/**
 * Everything that touches the competition sits behind this.
 *
 * Only the Leaderboard and the Rules stay open to an unpaid player — enough to
 * see what they are joining and what the rules are, and nothing that could earn
 * a point. The same rule is enforced in RLS, so this is presentation rather
 * than protection: a determined unpaid player who routed around this screen
 * would still be refused by the database.
 *
 * Admins pass regardless, or an admin who has not marked themselves paid would
 * be locked out of the panel they need to mark themselves paid with.
 */
export default function PaidRoute({ children }) {
  const { session, hasPaid, isAdmin, loading } = useAuth()

  if (loading || (session && hasPaid === null)) {
    return (
      <div className="page fade-in" style={{ alignItems: 'center', justifyContent: 'center' }}>
        <span className="spinner" />
      </div>
    )
  }
  if (!session) return <Navigate to="/login" replace />
  if (!hasPaid && !isAdmin) return <Navigate to="/payment" replace />
  return children
}
