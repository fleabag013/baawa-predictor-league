import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider } from './contexts/AuthContext'
import { RequireAuth, RequireUnpaid, RequireGuest, RequireAdmin } from './components/ProtectedRoute'

import Landing    from './pages/Landing'
import Signup     from './pages/Signup'
import Login      from './pages/Login'
import Payment    from './pages/Payment'
import Dashboard  from './pages/Dashboard'
import Matches    from './pages/Matches'
import AdminLogin from './pages/admin/AdminLogin'
import AdminPanel from './pages/admin/AdminPanel'

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          {/* Public */}
          <Route path="/" element={<Landing />} />

          {/* Guest-only (redirect if already logged in) */}
          <Route path="/signup" element={
            <RequireGuest><Signup /></RequireGuest>
          } />
          <Route path="/login" element={
            <RequireGuest><Login /></RequireGuest>
          } />

          {/* Unpaid users only */}
          <Route path="/payment" element={
            <RequireUnpaid><Payment /></RequireUnpaid>
          } />

          {/* Authenticated + paid */}
          <Route path="/dashboard" element={
            <RequireAuth><Dashboard /></RequireAuth>
          } />

          {/* Matches — public, no auth required */}
          <Route path="/matches" element={<Matches />} />

          {/* Admin */}
          <Route path="/admin" element={<AdminLogin />} />
          <Route path="/admin/panel" element={
            <RequireAdmin><AdminPanel /></RequireAdmin>
          } />

          {/* Fallback */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}
