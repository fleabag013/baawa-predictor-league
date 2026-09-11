import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider } from './contexts/AuthContext'
import ProtectedRoute from './components/ProtectedRoute'
import PaidRoute from './components/PaidRoute'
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
import LeagueTable from './pages/LeagueTable'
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
          {/* Open to any signed-in player, paid or not — see the table, read the rules. */}
          {/* Public: the league is shown to people without accounts. The guest
              views behind these two carry no names, no payment state and no chat. */}
          <Route path="/leaderboard" element={<Leaderboard />} />

          {/* Behind the payment gate. */}
          <Route path="/predictions" element={<PaidRoute><Predictions /></PaidRoute>} />
          <Route path="/picks-left"  element={<PaidRoute><PicksLeft /></PaidRoute>} />
          <Route path="/fixtures"    element={<PaidRoute><Matches /></PaidRoute>} />
          {/* The real league table. ProtectedRoute, not PaidRoute: it is public
              information and there is no reason to hold it behind the pot. */}
          <Route path="/table"       element={<LeagueTable />} />
          <Route path="/sidelines"   element={<PaidRoute><Sidelines /></PaidRoute>} />
          <Route path="/player/:playerId" element={<PaidRoute><PlayerProfile /></PaidRoute>} />
          <Route path="/history/:leagueId/:username" element={<PaidRoute><PointsHistory /></PaidRoute>} />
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
