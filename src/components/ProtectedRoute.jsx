import { Navigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'

export function RequireAuth({ children }) {
  const { user, loading } = useAuth()
  if (loading) return null
  if (!user) return <Navigate to="/login" replace />
  if (!user.paid) return <Navigate to="/payment" replace />
  return children
}

export function RequireUnpaid({ children }) {
  const { user, loading } = useAuth()
  if (loading) return null
  if (!user) return <Navigate to="/login" replace />
  if (user.paid) return <Navigate to="/dashboard" replace />
  return children
}

export function RequireGuest({ children }) {
  const { user, loading } = useAuth()
  if (loading) return null
  if (user) {
    return <Navigate to={user.paid ? '/dashboard' : '/payment'} replace />
  }
  return children
}

export function RequireAdmin({ children }) {
  const { isAdmin, loading } = useAuth()
  if (loading) return null
  if (!isAdmin) return <Navigate to="/admin" replace />
  return children
}
