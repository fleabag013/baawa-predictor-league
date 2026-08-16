import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import BaawaHeader from '../components/BaawaHeader'
import { supabase } from '../lib/supabase'
import { signOut } from '../services/auth'
import { getCurrentLeague, getMyEntries } from '../services/predictions'

/**
 * How to pay, and whether it has landed.
 *
 * The World Cup hardcoded the UPI details, so changing them meant a deploy.
 * They live in the `settings` table now and the admin edits them in place.
 */
export default function Payment() {
  const nav = useNavigate()
  const { user } = useAuth()

  const [settings, setSettings] = useState(null)
  const [league,   setLeague]   = useState(null)
  const [paid,     setPaid]     = useState(false)
  const [loading,  setLoading]  = useState(true)
  const [checking, setChecking] = useState(false)
  const [copied,   setCopied]   = useState(false)
  const [note,     setNote]     = useState('')

  async function refresh() {
    const lg = await getCurrentLeague()
    const entries = await getMyEntries()
    setLeague(lg)
    setPaid(entries.find(e => e.league_id === lg?.id)?.paid === true)
    return entries.find(e => e.league_id === lg?.id)?.paid === true
  }

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const { data } = await supabase.from('settings')
          .select('upi_id, upi_name, payment_note').maybeSingle()
        if (!active) return
        setSettings(data)
        await refresh()
      } catch (e) { console.warn('[payment]', e.message) }
      finally { if (active) setLoading(false) }
    })()
    return () => { active = false }
  }, [user?.id])

  async function copy() {
    try {
      await navigator.clipboard.writeText(settings?.upi_id ?? '')
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch { setNote('Could not copy — select it by hand.') }
  }

  async function check() {
    setChecking(true); setNote('')
    try {
      const isPaid = await refresh()
      if (isPaid) nav('/dashboard')
      else setNote('Not marked paid yet. The admin has to confirm it — give them a nudge.')
    } finally { setChecking(false) }
  }

  if (loading) return (
    <div className="page fade-in" style={{ alignItems: 'center', justifyContent: 'center' }}>
      <span className="spinner" />
    </div>
  )

  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingBottom: 88 }}>
      <div style={{ width: '100%', maxWidth: 460, margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24 }}>
          <BaawaHeader page="payment" />
          <button className="nav-btn" onClick={async () => { await signOut(); nav('/') }}>Sign out</button>
        </div>

        {paid ? (
          <Card>
            <div style={{ textAlign: 'center', padding: '20px 0' }}>
              <div style={{ fontSize: 40, marginBottom: 12 }}>✓</div>
              <div style={{ fontWeight: 600, fontSize: 17, marginBottom: 6 }}>You're paid up</div>
              <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 18 }}>
                You're eligible for prizes in {league?.name ?? 'this league'}.
              </div>
              <button className="btn btn-primary" onClick={() => nav('/dashboard')}>Go to dashboard</button>
            </div>
          </Card>
        ) : (
          <>
            <Card>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 6 }}>Entry fee</div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 34, color: 'var(--gold)', lineHeight: 1 }}>
                ₹{(league?.entry_fee ?? 0).toLocaleString('en-IN')}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 6 }}>
                for {league?.name ?? 'the current league'}
              </div>
            </Card>

            <Card>
              <H>Pay by UPI</H>
              {settings?.upi_id ? (
                <>
                  <div style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    background: 'var(--card-hover)', borderRadius: 10, padding: '12px 14px', marginBottom: 10,
                  }}>
                    <span style={{ flex: 1, fontFamily: 'var(--font-mono)', fontSize: 14, wordBreak: 'break-all' }}>
                      {settings.upi_id}
                    </span>
                    <button className="nav-btn" onClick={copy} style={{ fontSize: 12, flexShrink: 0 }}>
                      {copied ? 'Copied ✓' : 'Copy'}
                    </button>
                  </div>
                  {settings.upi_name && (
                    <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Account name: {settings.upi_name}</div>
                  )}
                </>
              ) : (
                <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: 0 }}>
                  The admin hasn't added payment details yet — ask them directly.
                </p>
              )}
              {settings?.payment_note && (
                <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 12, marginBottom: 0, lineHeight: 1.6 }}>
                  {settings.payment_note}
                </p>
              )}
            </Card>

            <Card>
              <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: '0 0 14px', lineHeight: 1.6 }}>
                Once you've sent it, the admin marks you as paid. That's a manual step,
                so it isn't instant — you can keep making picks in the meantime.
                Only paid entries are eligible for prizes.
              </p>
              {note && <p style={{ fontSize: 12, color: 'var(--red)', marginTop: 0 }}>{note}</p>}
              <button className="btn btn-primary" onClick={check} disabled={checking}>
                {checking ? 'Checking…' : '🔄 Check payment status'}
              </button>
              <button className="nav-btn" onClick={() => nav('/dashboard')}
                style={{ display: 'block', margin: '12px auto 0', fontSize: 13 }}>
                Skip for now →
              </button>
            </Card>
          </>
        )}
      </div>
    </div>
  )
}

function Card({ children }) {
  return <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 14, padding: '18px 20px', marginBottom: 12 }}>{children}</div>
}
function H({ children }) {
  return <h2 style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '.08em', color: 'var(--accent)', margin: '0 0 12px' }}>{children}</h2>
}
