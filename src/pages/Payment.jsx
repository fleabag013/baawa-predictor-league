import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import BaawaHeader from '../components/BaawaHeader'
import { supabase } from '../lib/supabase'
import { signOut } from '../services/auth'
import { getCurrentLeague } from '../services/predictions'
import { leagueTitle } from '../utils/league'

/**
 * How to pay, and whether it has landed.
 *
 * ── The bug this page had ───────────────────────────────────────────────────
 *
 * It decided whether you had paid by calling getMyEntries() and picking the
 * first entry for the current league. That function had no player_id filter and
 * the RLS policy on league_entries allows reading everybody's rows, so `find()`
 * returned whoever came back first — the admin, who is paid. Every unpaid player
 * was shown "You're paid up" and never reached the UPI details, while the gate
 * kept sending them back here. Nobody new could get in.
 *
 * The fix is to stop deriving it. `hasPaid` comes from has_paid_entry(), a
 * SECURITY DEFINER function scoped to auth.uid() — the SAME function the gate
 * uses. The page and the gate now cannot disagree, because there is only one
 * answer to disagree about.
 *
 * ── The UPI details ─────────────────────────────────────────────────────────
 *
 * The World Cup hardcoded the VPA in this file and the QR at /public/qr-code.png,
 * so changing either meant a deploy. The QR is still a file — it is an image, and
 * it changes roughly never — but the VPA, the account name and the note come from
 * the `settings` table, editable in the admin panel.
 */
export default function Payment() {
  const nav = useNavigate()
  const { user, username, hasPaid, refreshPaid } = useAuth()

  const [settings, setSettings] = useState(null)
  const [league,   setLeague]   = useState(null)
  const [loading,  setLoading]  = useState(true)
  const [checking, setChecking] = useState(false)
  const [copied,   setCopied]   = useState(false)
  const [note,     setNote]     = useState('')
  const [qrFailed, setQrFailed] = useState(false)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const [{ data }, lg] = await Promise.all([
          supabase.from('settings').select('upi_id, upi_name, payment_note, qr_amount').maybeSingle(),
          getCurrentLeague(),
        ])
        if (!active) return
        setSettings(data)
        setLeague(lg)
      } catch (e) { console.warn('[payment]', e.message) }
      finally { if (active) setLoading(false) }
    })()
    return () => { active = false }
  }, [user?.id])

  const fee = league?.entry_fee ?? 0
  // The QR encodes a fixed amount. If the entry fee has since changed, showing it
  // would invite everyone to pay the wrong number — so it is withheld rather
  // than shown alongside a figure it does not actually charge.
  const qrAmount    = settings?.qr_amount
  const qrDisagrees = qrAmount != null && qrAmount !== fee
  const showQr      = !qrFailed && !qrDisagrees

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
      await refreshPaid()
      // hasPaid is state and will not have updated yet in this closure, so ask
      // the database directly for the redirect decision.
      const { data } = await supabase.rpc('has_paid_entry')
      if (data === true) nav('/dashboard')
      else setNote('Not marked paid yet — the admin confirms it by hand, so it is not instant.')
    } finally { setChecking(false) }
  }

  // Only this page's OWN data gates the spinner. hasPaid being unknown does not:
  // this screen exists to tell somebody how to pay, so when the answer has not
  // arrived the useful default is to show them how, not to show them nothing. The
  // congratulations card needs a definite yes, and PaidRoute still refuses to let
  // an unknown state through to the rest of the app.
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
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="nav-btn" onClick={() => nav('/dashboard')}>← Dashboard</button>
            <button className="nav-btn" onClick={async () => { await signOut(); nav('/') }}>Sign out</button>
          </div>
        </div>

        {hasPaid === true ? (
          <Card>
            <div style={{ textAlign: 'center', padding: '20px 0' }}>
              <div style={{ fontSize: 40, marginBottom: 12, color: 'var(--pine)' }}>✓</div>
              <div style={{ fontWeight: 600, fontSize: 17, marginBottom: 6 }}>You&apos;re paid up</div>
              <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 18 }}>
                You&apos;re eligible for prizes in {league ? leagueTitle(league.sequence, league.name) : 'this league'}.
              </div>
              <button className="btn btn-primary" onClick={() => nav('/dashboard')}>Go to dashboard</button>
            </div>
          </Card>
        ) : (
          <>
            <Card>
              <p style={{ fontSize: 14, color: 'var(--text-muted)', margin: 0, lineHeight: 1.6 }}>
                Hey <span style={{ color: 'var(--accent)', fontWeight: 600 }}>{username}</span> — pay
                {' '}<span style={{ color: 'var(--gold)', fontWeight: 600 }}>₹{fee.toLocaleString('en-IN')}</span>
                {' '}to join {league ? leagueTitle(league.sequence, league.name) : 'the league'}.
              </p>
            </Card>

            {/* ── Scan ──────────────────────────────────────────────────────
                A UPI QR is black on white by design. Rendering it on the dark
                page background would invert the contrast the scanner relies on,
                so it sits on its own white card — as it did in the World Cup
                build, for the same reason. */}
            <Card>
              <H>Scan to pay</H>
              {showQr ? (
                <>
                  <div style={{
                    background: '#fff', borderRadius: 14, padding: 16,
                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10,
                  }}>
                    <img
                      src="/qr-code.png"
                      alt="UPI QR code"
                      style={{ width: '100%', maxWidth: 230, borderRadius: 8, display: 'block' }}
                      onError={() => setQrFailed(true)}
                    />
                    <div style={{
                      fontFamily: 'var(--font-mono)', color: '#111',
                      fontWeight: 700, fontSize: 22, letterSpacing: '.04em',
                    }}>
                      ₹{fee.toLocaleString('en-IN')}
                    </div>
                  </div>
                  {/* qr_amount NULL means the code carries no amount (the plain
                      GPay QR in use since League 3), so the player types it.
                      Saying "already set" over a blank amount field is how
                      people end up paying the wrong figure. */}
                  <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '12px 0 0', lineHeight: 1.6 }}>
                    {qrAmount == null
                      ? <>Scan with any UPI app, enter <b style={{ color: 'var(--gold)' }}>₹{fee.toLocaleString('en-IN')}</b>, and put your username in the note.</>
                      : <>The amount is already set — any UPI app will fill in ₹{fee.toLocaleString('en-IN')} when you scan it.</>}
                  </p>
                </>
              ) : (
                <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: 0, lineHeight: 1.6 }}>
                  {qrDisagrees
                    ? `The saved QR charges ₹${Number(qrAmount).toLocaleString('en-IN')}, but the fee for this league is ₹${fee.toLocaleString('en-IN')}. Use the UPI ID below and enter the amount by hand — and tell the admin the QR needs replacing.`
                    : 'The QR code is missing — use the UPI ID below.'}
                </p>
              )}
            </Card>

            {/* ── Or by UPI ID ─────────────────────────────────────────────── */}
            <Card>
              <H>Or pay by UPI ID</H>
              {settings?.upi_id ? (
                <>
                  <div style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    background: 'var(--card-hover)', borderRadius: 10, padding: '12px 14px',
                  }}>
                    <span style={{ flex: 1, fontFamily: 'var(--font-mono)', fontSize: 15, wordBreak: 'break-all' }}>
                      {settings.upi_id}
                    </span>
                    <button className="nav-btn" onClick={copy} style={{ fontSize: 12, flexShrink: 0 }}>
                      {copied ? 'Copied ✓' : 'Copy'}
                    </button>
                  </div>
                  <dl style={{ margin: '14px 0 0', fontSize: 13 }}>
                    {settings.upi_name && (
                      <Row label="Account name" value={settings.upi_name} />
                    )}
                    <Row label="Amount" value={`₹${fee.toLocaleString('en-IN')}`} mono />
                    <Row label="Add to the note" value={username ?? 'your username'} mono />
                  </dl>
                </>
              ) : (
                <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: 0 }}>
                  The admin hasn&apos;t added payment details yet — ask them directly.
                </p>
              )}
              {settings?.payment_note && (
                <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 14, marginBottom: 0, lineHeight: 1.6 }}>
                  {settings.payment_note}
                </p>
              )}
            </Card>

            <Card>
              <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: '0 0 14px', lineHeight: 1.6 }}>
                Put your username in the payment note, or the admin cannot tell whose
                money it is. Once they confirm it you can pick — until then the rest
                of the app stays locked.
              </p>
              {note && <p style={{ fontSize: 12, color: 'var(--red)', marginTop: 0 }}>{note}</p>}
              <button className="btn btn-primary" onClick={check} disabled={checking}>
                {checking ? 'Checking…' : 'Check payment status'}
              </button>
            </Card>
          </>
        )}
      </div>
    </div>
  )
}

function Row({ label, value, mono }) {
  return (
    <div style={{
      display: 'flex', justifyContent: 'space-between', gap: 12,
      padding: '7px 0', borderTop: '1px solid var(--border)',
    }}>
      <dt style={{ color: 'var(--text-muted)' }}>{label}</dt>
      <dd style={{
        margin: 0, textAlign: 'right', wordBreak: 'break-all',
        fontFamily: mono ? 'var(--font-mono)' : undefined,
      }}>{value}</dd>
    </div>
  )
}

function Card({ children }) {
  return <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 14, padding: '18px 20px', marginBottom: 12 }}>{children}</div>
}
function H({ children }) {
  return <h2 style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '.08em', color: 'var(--accent)', margin: '0 0 12px' }}>{children}</h2>
}
