import { createContext, useContext, useState, useEffect } from 'react'

const AuthContext = createContext(null)

const SESSION_KEY = 'wcpl_session'
const ADMIN_KEY   = 'wcpl_admin'

export function AuthProvider({ children }) {
  const [user, setUser]         = useState(null)
  const [isAdmin, setIsAdmin]   = useState(false)
  const [loading, setLoading]   = useState(true)

  useEffect(() => {
    try {
      const raw = localStorage.getItem(SESSION_KEY)
      if (raw) setUser(JSON.parse(raw))
      setIsAdmin(localStorage.getItem(ADMIN_KEY) === 'true')
    } catch {
      // corrupted storage — clear it
      localStorage.removeItem(SESSION_KEY)
    } finally {
      setLoading(false)
    }
  }, [])

  function login(userData) {
    const data = { id: userData.id, username: userData.username, paid: userData.paid }
    setUser(data)
    localStorage.setItem(SESSION_KEY, JSON.stringify(data))
  }

  function logout() {
    setUser(null)
    localStorage.removeItem(SESSION_KEY)
  }

  function refreshUser(updatedData) {
    const data = { ...user, ...updatedData }
    setUser(data)
    localStorage.setItem(SESSION_KEY, JSON.stringify(data))
  }

  function setPaid(paid) {
    const data = { ...user, paid }
    setUser(data)
    localStorage.setItem(SESSION_KEY, JSON.stringify(data))
  }

  function adminLogin() {
    setIsAdmin(true)
    localStorage.setItem(ADMIN_KEY, 'true')
  }

  function adminLogout() {
    setIsAdmin(false)
    localStorage.removeItem(ADMIN_KEY)
  }

  return (
    <AuthContext.Provider value={{ user, isAdmin, loading, login, logout, refreshUser, setPaid, adminLogin, adminLogout }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
