import { useRef, useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import PinInput from '../components/PinInput'
import BaawaLogo from '../components/BaawaLogo'
import HumanCheck from '../components/HumanCheck'
import { signIn } from '../services/auth'

export default function Login() {
  const nav = useNavigate()
  const [username, setUsername] = useState('')
  const [pin, setPin]           = useState('')
  const [error, setError]       = useState('')
  const [busy, setBusy]         = useState(false)
  const human = useRef(null)

  async function handleSubmit(e) {
    e.preventDefault()
    if (!username.trim()) return setError('Enter your username.')
    if (pin.length < 6)   return setError('Enter all 6 digits.')
    setBusy(true); setError('')
    try {
      const captchaToken = await human.current?.getToken()
      await signIn({ username, pin, captchaToken })
      nav('/dashboard')
    } catch (err) {
      setError(err.message)
      setPin('')
      human.current?.reset()   // the token is spent, even on a wrong PIN
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="page fade-in" style={{ alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ width: '100%', maxWidth: 340 }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 28 }}><BaawaLogo /></div>
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <input className="input" placeholder="Username" autoCapitalize="none" autoCorrect="off"
            value={username} onChange={e => setUsername(e.target.value)} />
          <div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8, textAlign: 'center' }}>Your 6-digit PIN</div>
            <PinInput value={pin} onChange={setPin} />
          </div>
          {error && <p style={{ color: 'var(--red)', fontSize: 12, textAlign: 'center', margin: 0 }}>{error}</p>}
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
        <HumanCheck ref={human} />
        <p style={{ textAlign: 'center', fontSize: 12, color: 'var(--text-muted)', marginTop: 20 }}>
          New here? <Link to="/signup" style={{ color: 'var(--accent)' }}>Create an account</Link>
        </p>
      </div>
    </div>
  )
}
