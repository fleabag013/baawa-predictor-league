import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { Analytics } from '@vercel/analytics/react'
import { AuthProvider } from './contexts/AuthContext'
import { RequireAuth, RequireUnpaid, RequireGuest, RequireAdmin } from './components/ProtectedRoute'

import Landing    from './pages/Landing'
import Signup     from './pages/Signup'
import Login      from './pages/Login'
import Payment    from './pages/Payment'
import Dashboard  from './pages/Dashboard'
import Matches          from './pages/Matches'
import Predictions      from './pages/Predictions'
import BonusPredictions from './pages/BonusPredictions'
import ViewPredictions  from './pages/ViewPredictions'
import Leaderboard from './pages/Leaderboard'
import Rules        from './pages/Rules'
import AdminLogin from './pages/admin/AdminLogin'
import AdminPanel from './pages/admin/AdminPanel'
import PointsHistory from './pages/PointsHistory'
import PicksLeft from './pages/PicksLeft'
import PlayerProfile from './pages/PlayerProfile'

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

          {/* Matches, Leaderboard, Rules, Player profiles — public, no auth required */}
          <Route path="/matches"          element={<Matches />} />
          <Route path="/leaderboard"      element={<Leaderboard />} />
          <Route path="/rules"            element={<Rules />} />
          <Route path="/player/:userId"   element={<PlayerProfile />} />

          {/* Authenticated + paid — prediction features */}
          <Route path="/predictions" element={
            <RequireAuth><Predictions /></RequireAuth>
          } />
          <Route path="/bonus" element={
            <RequireAuth><BonusPredictions /></RequireAuth>
          } />
          <Route path="/view-predictions" element={
            <RequireAuth><ViewPredictions /></RequireAuth>
          } />
          <Route path="/points-history" element={
            <RequireAuth><PointsHistory /></RequireAuth>
          } />
          <Route path="/picks-left" element={
            <RequireAuth><PicksLeft /></RequireAuth>
          } />

          {/* Admin */}
          <Route path="/admin" element={<AdminLogin />} />
          <Route path="/admin/panel" element={
            <RequireAdmin><AdminPanel /></RequireAdmin>
          } />

          {/* Fallback */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <Analytics />
      </BrowserRouter>
    </AuthProvider>
  )
}
