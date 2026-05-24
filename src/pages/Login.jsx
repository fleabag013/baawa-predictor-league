import { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { collection, query, where, getDocs } from 'firebase/firestore'
import { db } from '../firebase'
import { useAuth } from '../contexts/AuthContext'
import PinInput from '../components/PinInput'
import Logo from '../components/Logo'

export default function Login() {
  const nav = useNavigate()
  const { login } = useAuth()

  const [step, setStep]         = useState(0)
  const [username, setUsername] = useState('')
  const [pin, setPin]           = useState('')
  const [error, setError]       = useState('')
  const [loading, setLoading]   = useState(false)

  function clearError() { setError('') }

  // ── Step 0: find user ──
  async function handleUsername(e) {
    e.preventDefault()
    const trimmed = username.trim()
    if (!trimmed) return setError('Enter your username.')

    setLoading(true)
    setError('')
    try {
      const q    = query(collection(db, 'users'), where('usernameLower', '==', trimmed.toLowerCase()))
      const snap = await getDocs(q)
      if (snap.empty) {
        setError('No account found with that username.')
      } else {
        setStep(1)
      }
    } catch {
      setError('Network error — please try again.')
    } finally {
      setLoading(false)
    }
  }

  // ── Step 1: validate PIN ──
  async function handlePin(e) {
    e.preventDefault()
    if (pin.length < 6) return setError('Enter all 6 digits.')

    setLoading(true)
    setError('')
    try {
      // Re-fetch to get the latest paid status too
      const q    = query(collection(db, 'users'), where('usernameLower', '==', username.trim().toLowerCase()))
      const snap = await getDocs(q)
      const doc  = snap.docs[0]
      const data = doc.data()

      if (data.pin !== pin) {
        setError('Incorrect PIN. Please try again.')
        setPin('')
      } else {
        login({ id: doc.id, username: data.username, paid: data.paid })
        nav(data.paid ? '/dashboard' : '/payment')
      }
    } catch {
      setError('Network error — please try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="page fade-in">
      {/* Logo above card */}
      <div style={{ marginBottom: 28, textAlign: 'center' }}>
        <Logo variant="small" height={56} style={{ margin: '0 auto' }} />
      </div>

      <div className="card">
        <div className="text-center mb-24">
          <h1 style={{ fontFamily: 'var(--font-heading)', fontSize: 36, color: 'var(--text)' }}>
            Welcome Back
          </h1>
        </div>

        {/* Step dots */}
        <div className="steps">
          {[0, 1].map(i => (
            <div key={i} className={`step-dot${i === step ? ' active' : i < step ? ' done' : ''}`} />
          ))}
        </div>

        {/* ── Step 0 ── */}
        {step === 0 && (
          <form onSubmit={handleUsername}>
            <div className="input-group">
              <label className="input-label">Username</label>
              <input
                className="input"
                type="text"
                placeholder="Enter your username"
                value={username}
                onChange={e => { setUsername(e.target.value); clearError() }}
                autoFocus
                autoComplete="off"
              />
            </div>
            {error && <p className="error-msg">{error}</p>}
            <button className="btn btn-primary mt-16" type="submit" disabled={loading}>
              {loading ? <span className="spinner" /> : 'Continue →'}
            </button>
          </form>
        )}

        {/* ── Step 1 ── */}
        {step === 1 && (
          <form onSubmit={handlePin}>
            <p className="text-center mb-16" style={{ color: 'var(--text-muted)', fontSize: 14 }}>
              Enter your PIN for <span style={{ color: 'var(--text)', fontWeight: 600 }}>{username}</span>
            </p>
            <PinInput value={pin} onChange={v => { setPin(v); clearError() }} disabled={loading} />
            {error && <p className="error-msg">{error}</p>}
            <div style={{ display: 'flex', gap: 8, marginTop: 24 }}>
              <button type="button" className="btn btn-secondary" onClick={() => { setStep(0); setPin(''); clearError() }} disabled={loading}>
                ← Back
              </button>
              <button type="submit" className="btn btn-primary" disabled={loading}>
                {loading ? <span className="spinner" /> : 'Sign In'}
              </button>
            </div>
          </form>
        )}

        <hr className="divider" />
        <p className="text-center" style={{ fontSize: 14, color: 'var(--text-muted)' }}>
          New here?{' '}
          <Link to="/signup" style={{ color: 'var(--accent)', textDecoration: 'none' }}>Join the League</Link>
        </p>
      </div>
    </div>
  )
}
