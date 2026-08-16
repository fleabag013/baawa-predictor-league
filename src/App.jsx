import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider } from './contexts/AuthContext'
import ProtectedRoute from './components/ProtectedRoute'
import FAQBot from './components/FAQBot'
import AppFooter from './components/AppFooter'
import Landing from './pages/Landing'
import Login from './pages/Login'
import Signup from './pages/Signup'
import Dashboard from './pages/Dashboard'
import Predictions from './pages/Predictions'
import PicksLeft from './pages/PicksLeft'
import Leaderboard from './pages/Leaderboard'
import Matches from './pages/Matches'
import Sidelines from './pages/Sidelines'
import PlayerProfile from './pages/PlayerProfile'
import PointsHistory from './pages/PointsHistory'
import Rules from './pages/Rules'
import Payment from './pages/Payment'
import AdminPanel from './pages/admin/AdminPanel'

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/"       element={<Landing />} />
          <Route path="/login"  element={<Login />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/rules"  element={<Rules />} />

          <Route path="/payment"     element={<ProtectedRoute><Payment /></ProtectedRoute>} />
          <Route path="/dashboard"   element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
          <Route path="/predictions" element={<ProtectedRoute><Predictions /></ProtectedRoute>} />
          <Route path="/picks-left"  element={<ProtectedRoute><PicksLeft /></ProtectedRoute>} />
          <Route path="/leaderboard" element={<ProtectedRoute><Leaderboard /></ProtectedRoute>} />
          <Route path="/fixtures"    element={<ProtectedRoute><Matches /></ProtectedRoute>} />
          <Route path="/sidelines"   element={<ProtectedRoute><Sidelines /></ProtectedRoute>} />
          <Route path="/player/:playerId" element={<ProtectedRoute><PlayerProfile /></ProtectedRoute>} />
          <Route path="/history/:leagueId/:username" element={<ProtectedRoute><PointsHistory /></ProtectedRoute>} />
          <Route path="/admin"       element={<ProtectedRoute><AdminPanel /></ProtectedRoute>} />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>

        {/* Global: assistant + footer — always rendered, on every route */}
        <FAQBot />
        <AppFooter />
      </BrowserRouter>
    </AuthProvider>
  )
}
