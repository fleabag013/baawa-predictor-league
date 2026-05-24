import { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { collection, query, where, getDocs, addDoc, serverTimestamp } from 'firebase/firestore'
import { db } from '../firebase'
import { useAuth } from '../contexts/AuthContext'
import PinInput from '../components/PinInput'
import Logo from '../components/Logo'

const STEPS = ['Username', 'Set PIN', 'Confirm PIN']

export default function Signup() {
  const nav  = useNavigate()
  const { login } = useAuth()

  const [step, setStep]         = useState(0)
  const [username, setUsername] = useState('')
  const [pin, setPin]           = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [error, setError]       = useState('')
  const [loading, setLoading]   = useState(false)

  function clearError() { setError('') }

  // ── Step 0: pick username ──
  async function handleUsername(e) {
    e.preventDefault()
    const trimmed = username.trim()
    if (!trimmed) return setError('Username is required.')
    if (trimmed.length < 3) return setError('Username must be at least 3 characters.')
    if (!/^[a-zA-Z0-9_]+$/.test(trimmed)) return setError('Only letters, numbers, and underscores allowed.')

    setLoading(true)
    setError('')
    try {
      const q = query(
        collection(db, 'users'),
        where('usernameLower', '==', trimmed.toLowerCase())
      )
      const snap = await getDocs(q)
      if (!snap.empty) {
        setError('That username is already taken.')
      } else {
        setStep(1)
      }
    } catch {
      setError('Network error — please try again.')
    } finally {
      setLoading(false)
    }
  }

  // ── Step 1: set PIN ──
  function handleSetPin(e) {
    e.preventDefault()
    if (pin.length < 6) return setError('Please enter all 6 digits.')
    setError('')
    setStep(2)
  }

  // ── Step 2: confirm PIN + create account ──
  async function handleConfirm(e) {
    e.preventDefault()
    if (confirmPin.length < 6) return setError('Please enter all 6 digits.')
    if (confirmPin !== pin) {
      setError('PINs do not match. Please try again.')
      setConfirmPin('')
      return
    }

    setLoading(true)
    setError('')
    try {
      const docRef = await addDoc(collection(db, 'users'), {
        username: username.trim(),
        usernameLower: username.trim().toLowerCase(),
        pin,
        paid: false,
        createdAt: serverTimestamp(),
      })
      login({ id: docRef.id, username: username.trim(), paid: false })
      nav('/payment')
    } catch {
      setError('Failed to create account. Please try again.')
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
        {/* Header */}
        <div className="text-center mb-24">
          <h1 style={{ fontFamily: 'var(--font-heading)', fontSize: 36, color: 'var(--text)' }}>
            Create Account
          </h1>
        </div>

        {/* Step dots */}
        <div className="steps">
          {STEPS.map((_, i) => (
            <div key={i} className={`step-dot${i === step ? ' active' : i < step ? ' done' : ''}`} />
          ))}
        </div>

        {/* Step label */}
        <p style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: 13, marginBottom: 24 }}>
          Step {step + 1} of {STEPS.length} — <span style={{ color: 'var(--text)' }}>{STEPS[step]}</span>
        </p>

        {/* ── Step 0 ── */}
        {step === 0 && (
          <form onSubmit={handleUsername}>
            <div className="input-group">
              <label className="input-label">Choose a username</label>
              <input
                className="input"
                type="text"
                placeholder="e.g. goatfan26"
                value={username}
                onChange={e => { setUsername(e.target.value); clearError() }}
                autoFocus
                autoComplete="off"
                maxLength={24}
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
          <form onSubmit={handleSetPin}>
            <p className="text-center mb-16" style={{ color: 'var(--text-muted)', fontSize: 14 }}>
              Set a 6-digit PIN to secure your account
            </p>
            <PinInput value={pin} onChange={v => { setPin(v); clearError() }} />
            {error && <p className="error-msg">{error}</p>}
            <div style={{ display: 'flex', gap: 8, marginTop: 24 }}>
              <button type="button" className="btn btn-secondary" onClick={() => { setStep(0); setPin(''); clearError() }}>
                ← Back
              </button>
              <button type="submit" className="btn btn-primary">
                Continue →
              </button>
            </div>
          </form>
        )}

        {/* ── Step 2 ── */}
        {step === 2 && (
          <form onSubmit={handleConfirm}>
            <p className="text-center mb-16" style={{ color: 'var(--text-muted)', fontSize: 14 }}>
              Re-enter your PIN to confirm
            </p>
            <PinInput value={confirmPin} onChange={v => { setConfirmPin(v); clearError() }} disabled={loading} />
            {error && <p className="error-msg">{error}</p>}
            <div style={{ display: 'flex', gap: 8, marginTop: 24 }}>
              <button type="button" className="btn btn-secondary" onClick={() => { setStep(1); setConfirmPin(''); clearError() }} disabled={loading}>
                ← Back
              </button>
              <button type="submit" className="btn btn-primary" disabled={loading}>
                {loading ? <span className="spinner" /> : 'Create Account'}
              </button>
            </div>
          </form>
        )}

        <hr className="divider" />
        <p className="text-center" style={{ fontSize: 14, color: 'var(--text-muted)' }}>
          Already have an account?{' '}
          <Link to="/login" style={{ color: 'var(--accent)', textDecoration: 'none' }}>Sign in</Link>
        </p>
      </div>
    </div>
  )
}
