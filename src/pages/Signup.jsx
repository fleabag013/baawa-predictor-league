import { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import PinInput from '../components/PinInput'
import BaawaLogo from '../components/BaawaLogo'
import { signUp, isUsernameAvailable } from '../services/auth'
import { flushNotifications } from '../services/notify'

/** Same four-step flow as the World Cup signup: username → full name → PIN →
 *  confirm PIN. The availability check is advisory here; the real guarantee is
 *  a unique index, so a race resolves at the database rather than being lost. */
export default function Signup() {
  const nav = useNavigate()
  const [step, setStep] = useState(0)
  const [username, setUsername] = useState('')
  const [fullName, setFullName] = useState('')
  const [pin, setPin]           = useState('')
  const [confirmPin, setConfirm] = useState('')
  const [error, setError]       = useState('')
  const [busy, setBusy]         = useState(false)

  async function checkUsername(e) {
    e.preventDefault()
    const t = username.trim()
    if (!/^[A-Za-z0-9_]{3,20}$/.test(t)) return setError('3-20 letters, numbers or underscores.')
    setBusy(true); setError('')
    try {
      if (await isUsernameAvailable(t)) setStep(1)
      else setError('That username is already taken.')
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }

  function checkName(e) {
    e.preventDefault()
    const t = fullName.trim()
    if (t.length < 2 || t.length > 50) return setError('Full name must be 2-50 characters.')
    if (!/^[A-Za-z\s'-]+$/.test(t)) return setError("Only letters, spaces, hyphens and apostrophes.")
    setError(''); setStep(2)
  }

  function checkPin(e) {
    e.preventDefault()
    if (pin.length < 6) return setError('Enter all 6 digits.')
    setError(''); setStep(3)
  }

  async function finish(e) {
    e.preventDefault()
    if (confirmPin !== pin) { setConfirm(''); return setError('PINs do not match.') }
    setBusy(true); setError('')
    try {
      await signUp({ username, fullName, pin })
      // Tells the server there is something to announce; carries no payload and
      // is never awaited, so a slow or blocked request cannot delay the
      // redirect. If it is lost, the 15-minute sync sends it instead.
      flushNotifications()
      nav('/dashboard')
    } catch (err) {
      setError(err.message)
      if (/taken/i.test(err.message)) { setStep(0) }
    } finally { setBusy(false) }
  }

  const steps = [
    { label: 'Pick a username', onSubmit: checkUsername, body: (
      <input className="input" placeholder="Username" autoCapitalize="none" autoCorrect="off"
        value={username} onChange={e => setUsername(e.target.value)} /> ) },
    { label: 'Your full name', onSubmit: checkName, body: (
      <input className="input" placeholder="Full name"
        value={fullName} onChange={e => setFullName(e.target.value)} /> ) },
    { label: 'Choose a 6-digit PIN', onSubmit: checkPin, body: <PinInput value={pin} onChange={setPin} /> },
    { label: 'Confirm your PIN', onSubmit: finish, body: <PinInput value={confirmPin} onChange={setConfirm} /> },
  ]
  const s = steps[step]

  return (
    <div className="page fade-in" style={{ alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ width: '100%', maxWidth: 340 }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 24 }}><BaawaLogo /></div>
        <div style={{ display: 'flex', gap: 4, justifyContent: 'center', marginBottom: 20 }}>
          {steps.map((_, i) => (
            <span key={i} style={{
              width: 28, height: 3, borderRadius: 2,
              background: i <= step ? 'var(--accent)' : 'var(--border)',
            }} />
          ))}
        </div>
        <form onSubmit={s.onSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', textAlign: 'center' }}>{s.label}</div>
          {s.body}
          {error && <p style={{ color: 'var(--red)', fontSize: 12, textAlign: 'center', margin: 0 }}>{error}</p>}
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Please wait…' : step === 3 ? 'Create account' : 'Continue'}
          </button>
          {step > 0 && (
            <button type="button" className="nav-btn" onClick={() => { setError(''); setStep(step - 1) }}>← Back</button>
          )}
        </form>
        <p style={{ textAlign: 'center', fontSize: 12, color: 'var(--text-muted)', marginTop: 20 }}>
          Already have an account? <Link to="/login" style={{ color: 'var(--accent)' }}>Sign in</Link>
        </p>
      </div>
    </div>
  )
}
