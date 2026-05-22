import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { collection, query, where, getDocs } from 'firebase/firestore'
import { db } from '../firebase'
import { useAuth } from '../contexts/AuthContext'

const STEPS = [
  { icon: '1', text: 'Scan the QR code with Google Pay / any UPI app' },
  { icon: '2', text: 'Send exactly ₹500 with your username in the note' },
  { icon: '3', text: 'Wait for the admin to verify your payment' },
  { icon: '4', text: 'Click "Check Status" — you\'ll be redirected automatically' },
]

export default function Payment() {
  const { user, logout, refreshUser } = useAuth()
  const nav = useNavigate()

  const [checking, setChecking] = useState(false)
  const [msg, setMsg]           = useState('')

  async function checkStatus() {
    setChecking(true)
    setMsg('')
    try {
      const q    = query(collection(db, 'users'), where('usernameLower', '==', user.username.toLowerCase()))
      const snap = await getDocs(q)
      if (!snap.empty) {
        const data = snap.docs[0].data()
        refreshUser({ paid: data.paid })
        if (data.paid) {
          nav('/dashboard')
        } else {
          setMsg('Payment not confirmed yet. Please try again shortly.')
        }
      }
    } catch {
      setMsg('Network error — please try again.')
    } finally {
      setChecking(false)
    }
  }

  function handleLogout() {
    logout()
    nav('/')
  }

  return (
    <div className="page fade-in">
      <div className="card" style={{ maxWidth: 460 }}>
        {/* Header */}
        <div className="text-center" style={{ marginBottom: 24 }}>
          <p style={{ fontFamily: 'var(--font-heading)', fontSize: 12, letterSpacing: '0.25em', color: 'var(--gold)', marginBottom: 6 }}>
            ENTRY FEE
          </p>
          <h1 style={{ fontFamily: 'var(--font-heading)', fontSize: 40, color: 'var(--text)' }}>
            Complete Payment
          </h1>
          <p style={{ color: 'var(--text-muted)', fontSize: 14, marginTop: 8 }}>
            Hey <span style={{ color: 'var(--accent)', fontWeight: 600 }}>{user?.username}</span>!
            Pay ₹500 to join the league.
          </p>
        </div>

        {/* QR Code */}
        <div style={{
          background: '#fff',
          borderRadius: 16,
          padding: 16,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          marginBottom: 24,
          gap: 12,
        }}>
          <img
            src="/qr-code.png"
            alt="GPay QR Code"
            style={{ width: '100%', maxWidth: 220, borderRadius: 8, display: 'block' }}
            onError={e => {
              e.target.style.display = 'none'
              e.target.nextSibling.style.display = 'flex'
            }}
          />
          {/* Placeholder shown if image fails to load */}
          <div style={{
            display: 'none',
            width: 220, height: 220,
            background: '#f0f0f0',
            borderRadius: 8,
            alignItems: 'center',
            justifyContent: 'center',
            flexDirection: 'column',
            gap: 8,
            color: '#888',
            fontSize: 13,
            textAlign: 'center',
            padding: 16,
          }}>
            <span style={{ fontSize: 40 }}>📲</span>
            <span>Place your QR code at<br /><strong>/public/qr-code.png</strong></span>
          </div>
          <p style={{ color: '#111', fontWeight: 700, fontSize: 22, letterSpacing: '0.05em' }}>₹500</p>
        </div>

        {/* Steps */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 24 }}>
          {STEPS.map((s, i) => (
            <div key={i} style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 12,
              padding: '10px 14px',
              background: 'var(--bg)',
              borderRadius: 10,
              border: '1px solid var(--border)',
            }}>
              <span style={{
                minWidth: 24, height: 24,
                background: 'var(--accent)',
                color: '#000',
                borderRadius: '50%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 11,
                fontWeight: 700,
              }}>
                {s.icon}
              </span>
              <span style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.5 }}>{s.text}</span>
            </div>
          ))}
        </div>

        {/* Check status */}
        <button className="btn btn-primary" onClick={checkStatus} disabled={checking}>
          {checking ? <span className="spinner" /> : '🔄 Check Payment Status'}
        </button>

        {msg && (
          <p className="info-msg mt-12" style={{ color: msg.includes('not') ? 'var(--gold)' : 'var(--accent)' }}>
            {msg}
          </p>
        )}

        <hr className="divider" />
        <button className="btn btn-ghost" onClick={handleLogout}>
          Sign out
        </button>
      </div>
    </div>
  )
}
