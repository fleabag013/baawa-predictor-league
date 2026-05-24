import { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import Logo from '../../components/Logo'

const ADMIN_PASSWORD = 'wcpl2026'

export default function AdminLogin() {
  const { adminLogin } = useAuth()
  const nav = useNavigate()

  const [password, setPassword] = useState('')
  const [error, setError]       = useState('')
  const [loading, setLoading]   = useState(false)
  const [visible, setVisible]   = useState(false)

  function handleSubmit(e) {
    e.preventDefault()
    if (!password) return setError('Enter the admin password.')

    setLoading(true)
    setTimeout(() => {
      if (password === ADMIN_PASSWORD) {
        adminLogin()
        nav('/admin/panel')
      } else {
        setError('Incorrect password.')
        setPassword('')
      }
      setLoading(false)
    }, 400)
  }

  return (
    <div className="page fade-in">
      {/* Logo above card */}
      <div style={{ marginBottom: 28, textAlign: 'center' }}>
        <Logo variant="small" height={52} style={{ margin: '0 auto' }} />
      </div>

      <div className="card" style={{ maxWidth: 380 }}>
        <div className="text-center mb-24">
          <div style={{ fontSize: 28, marginBottom: 8 }}>🔐</div>
          <h1 style={{ fontFamily: 'var(--font-heading)', fontSize: 36, color: 'var(--text)' }}>
            Admin Access
          </h1>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="input-group">
            <label className="input-label">Password</label>
            <div style={{ position: 'relative' }}>
              <input
                className="input"
                type={visible ? 'text' : 'password'}
                placeholder="Enter admin password"
                value={password}
                onChange={e => { setPassword(e.target.value); setError('') }}
                autoFocus
                style={{ paddingRight: 44 }}
              />
              <button
                type="button"
                onClick={() => setVisible(v => !v)}
                style={{
                  position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)',
                  background: 'none', border: 'none', cursor: 'pointer',
                  color: 'var(--text-muted)', fontSize: 16, padding: 0,
                }}
              >
                {visible ? '🙈' : '👁️'}
              </button>
            </div>
          </div>
          {error && <p className="error-msg">{error}</p>}
          <button className="btn btn-primary mt-16" type="submit" disabled={loading}>
            {loading ? <span className="spinner" /> : 'Access Panel →'}
          </button>
        </form>

        <hr className="divider" />
        <Link to="/" style={{ display: 'block', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13, textDecoration: 'none' }}>
          ← Back to home
        </Link>
      </div>
    </div>
  )
}
