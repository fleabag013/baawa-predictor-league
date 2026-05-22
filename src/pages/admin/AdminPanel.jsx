import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { collection, getDocs, doc, updateDoc, orderBy, query, getDoc } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from '../../firebase'
import { useAuth } from '../../contexts/AuthContext'
import PinInput from '../../components/PinInput'

export default function AdminPanel() {
  const { adminLogout } = useAuth()
  const nav = useNavigate()

  const [tab, setTab]         = useState('players')

  // ── Fixtures sync state ──
  const [syncing, setSyncing]       = useState(false)
  const [syncMsg, setSyncMsg]       = useState('')
  const [syncCache, setSyncCache]   = useState(null)  // last cache doc from Firestore
  const [users, setUsers]     = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState('')

  // PIN reset modal state
  const [resetModal, setResetModal]   = useState(null) // { id, username }
  const [newPin, setNewPin]           = useState('')
  const [resetLoading, setResetLoading] = useState(false)
  const [resetMsg, setResetMsg]       = useState('')

  const fetchUsers = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const q    = query(collection(db, 'users'), orderBy('createdAt', 'desc'))
      const snap = await getDocs(q)
      setUsers(snap.docs.map(d => ({ id: d.id, ...d.data() })))
    } catch {
      setError('Failed to load users.')
    } finally {
      setLoading(false)
    }
  }, [])

  const fetchSyncCache = useCallback(async () => {
    try {
      const snap = await getDoc(doc(db, 'cache', 'fixtures_2026'))
      setSyncCache(snap.exists() ? snap.data() : null)
    } catch {
      // non-critical — just won't show last-sync info
    }
  }, [])

  useEffect(() => { fetchUsers(); fetchSyncCache() }, [fetchUsers, fetchSyncCache])

  async function handleSyncFixtures() {
    setSyncing(true)
    setSyncMsg('')
    try {
      const fn     = httpsCallable(functions, 'syncFixtures')
      const result = await fn()
      setSyncMsg(result.data?.message ?? 'Sync complete.')
      await fetchSyncCache()
    } catch (err) {
      setSyncMsg(`Error: ${err.message ?? 'Sync failed. Check Cloud Function logs.'}`)
    } finally {
      setSyncing(false)
    }
  }

  async function togglePaid(user) {
    try {
      await updateDoc(doc(db, 'users', user.id), { paid: !user.paid })
      setUsers(prev => prev.map(u => u.id === user.id ? { ...u, paid: !u.paid } : u))
    } catch {
      alert('Failed to update payment status.')
    }
  }

  async function resetPin() {
    if (newPin.length < 6) return setResetMsg('Enter all 6 digits.')
    setResetLoading(true)
    setResetMsg('')
    try {
      await updateDoc(doc(db, 'users', resetModal.id), { pin: newPin })
      setResetMsg('PIN updated successfully!')
      setTimeout(() => {
        setResetModal(null)
        setNewPin('')
        setResetMsg('')
      }, 1200)
    } catch {
      setResetMsg('Failed to reset PIN.')
    } finally {
      setResetLoading(false)
    }
  }

  function handleLogout() {
    adminLogout()
    nav('/')
  }

  const paid    = users.filter(u => u.paid)
  const pending = users.filter(u => !u.paid)
  const prize   = paid.length * 500

  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingTop: 32, paddingBottom: 40 }}>
      <div style={{ width: '100%', maxWidth: 700 }}>

        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 28 }}>
          <div>
            <p style={{ fontFamily: 'var(--font-heading)', fontSize: 11, letterSpacing: '0.25em', color: 'var(--text-muted)' }}>WCPL 2026</p>
            <h1 style={{ fontFamily: 'var(--font-heading)', fontSize: 32, color: 'var(--text)' }}>Admin Panel</h1>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-secondary" style={{ width: 'auto', padding: '8px 14px', fontSize: 13 }} onClick={fetchUsers}>
              ↻ Refresh
            </button>
            <button className="btn btn-ghost" style={{ width: 'auto', padding: '8px 14px' }} onClick={handleLogout}>
              Sign out
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="tabs">
          <button className={`tab${tab === 'players' ? ' active' : ''}`} onClick={() => setTab('players')}>
            Players ({users.length})
          </button>
          <button className={`tab${tab === 'stats' ? ' active' : ''}`} onClick={() => setTab('stats')}>
            Stats
          </button>
          <button className={`tab${tab === 'fixtures' ? ' active' : ''}`} onClick={() => setTab('fixtures')}>
            Fixtures
          </button>
        </div>

        {/* ── Players tab ── */}
        {tab === 'players' && (
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            {loading ? (
              <div style={{ padding: 40, textAlign: 'center' }}><span className="spinner" /></div>
            ) : error ? (
              <p className="error-msg" style={{ padding: 24 }}>{error}</p>
            ) : users.length === 0 ? (
              <p style={{ padding: 32, textAlign: 'center', color: 'var(--text-muted)' }}>No players yet.</p>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Username</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((u, i) => (
                      <tr key={u.id}>
                        <td style={{ color: 'var(--text-muted)', width: 40 }}>{i + 1}</td>
                        <td style={{ fontWeight: 600 }}>{u.username}</td>
                        <td>
                          <span className={`badge ${u.paid ? 'badge-paid' : 'badge-pending'}`}>
                            {u.paid ? '✓ Paid' : '⏳ Pending'}
                          </span>
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 8 }}>
                            <button
                              className={`btn ${u.paid ? 'btn-danger' : 'btn-primary'}`}
                              style={{ width: 'auto', padding: '6px 14px', fontSize: 12 }}
                              onClick={() => togglePaid(u)}
                            >
                              {u.paid ? 'Mark Unpaid' : 'Mark Paid'}
                            </button>
                            <button
                              className="btn btn-secondary"
                              style={{ width: 'auto', padding: '6px 14px', fontSize: 12 }}
                              onClick={() => { setResetModal(u); setNewPin(''); setResetMsg('') }}
                            >
                              Reset PIN
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ── Stats tab ── */}
        {tab === 'stats' && (
          <>
            <div className="stats-grid">
              <div className="stat-card">
                <div className="stat-value" style={{ color: 'var(--text)' }}>{users.length}</div>
                <div className="stat-label">Total Players</div>
              </div>
              <div className="stat-card">
                <div className="stat-value" style={{ color: 'var(--accent)' }}>{paid.length}</div>
                <div className="stat-label">Paid</div>
              </div>
              <div className="stat-card">
                <div className="stat-value" style={{ color: 'var(--gold)' }}>{pending.length}</div>
                <div className="stat-label">Pending</div>
              </div>
              <div className="stat-card">
                <div className="stat-value" style={{ color: 'var(--gold)' }}>₹{prize.toLocaleString('en-IN')}</div>
                <div className="stat-label">Prize Pool</div>
              </div>
            </div>

            {/* Prize breakdown */}
            <div className="card">
              <h3 style={{ fontFamily: 'var(--font-heading)', fontSize: 22, marginBottom: 16 }}>Prize Breakdown</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {[
                  { label: '🥇 1st Place', pct: 50 },
                  { label: '🥈 2nd Place', pct: 30 },
                  { label: '🥉 3rd Place', pct: 20 },
                ].map(p => (
                  <div key={p.label} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', background: 'var(--bg)', borderRadius: 8, border: '1px solid var(--border)' }}>
                    <span style={{ fontSize: 14 }}>{p.label}</span>
                    <div style={{ textAlign: 'right' }}>
                      <span style={{ color: 'var(--gold)', fontWeight: 700 }}>₹{Math.floor(prize * p.pct / 100).toLocaleString('en-IN')}</span>
                      <span style={{ color: 'var(--text-muted)', fontSize: 12, marginLeft: 6 }}>({p.pct}%)</span>
                    </div>
                  </div>
                ))}
              </div>
              <p style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 12, textAlign: 'center' }}>
                Based on {paid.length} paid player{paid.length !== 1 ? 's' : ''} × ₹500
              </p>
            </div>
          </>
        )}
      </div>

        {/* ── Fixtures tab ── */}
        {tab === 'fixtures' && (
          <div className="card">
            <h3 style={{ fontFamily: 'var(--font-heading)', fontSize: 24, marginBottom: 6 }}>Sync Fixtures</h3>
            <p style={{ color: 'var(--text-muted)', fontSize: 13, marginBottom: 24, lineHeight: 1.6 }}>
              Fetches all World Cup 2026 fixtures from API-Football (league=1, season=2026) and writes
              them to the <code style={{ color: 'var(--accent)', fontSize: 12 }}>matches</code> collection.
              Uses smart caching — won't re-fetch within 1 hour of the last sync.
            </p>

            {/* Last sync info */}
            {syncCache && (
              <div style={{
                background: 'var(--bg)', border: '1px solid var(--border)',
                borderRadius: 10, padding: '12px 16px', marginBottom: 20,
                display: 'flex', flexDirection: 'column', gap: 4,
              }}>
                <p style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  Last Sync
                </p>
                <p style={{ fontWeight: 600 }}>
                  {syncCache.count ?? '—'} fixtures
                </p>
                <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  {syncCache.lastFetched
                    ? syncCache.lastFetched.toDate().toLocaleString('en-IN')
                    : 'Never'}
                </p>
              </div>
            )}

            <button
              className="btn btn-primary"
              onClick={handleSyncFixtures}
              disabled={syncing}
            >
              {syncing ? <><span className="spinner" /> Syncing…</> : '⚡ Sync Fixtures Now'}
            </button>

            {syncMsg && (
              <p style={{
                marginTop: 14, fontSize: 13, lineHeight: 1.6,
                color: syncMsg.startsWith('Error') ? 'var(--red)' : 'var(--accent)',
                padding: '10px 14px',
                background: syncMsg.startsWith('Error') ? 'rgba(255,23,68,0.06)' : 'rgba(0,230,118,0.06)',
                border: `1px solid ${syncMsg.startsWith('Error') ? 'rgba(255,23,68,0.2)' : 'rgba(0,230,118,0.2)'}`,
                borderRadius: 8,
              }}>
                {syncMsg}
              </p>
            )}

            <hr className="divider" />

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <p style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                Notes
              </p>
              {[
                'Free tier = 100 requests/day — sync sparingly.',
                'First sync fetches all 80+ fixtures at once.',
                'Re-syncing updates scores for completed matches.',
                'Deploy the Cloud Function before using this button.',
              ].map((n, i) => (
                <p key={i} style={{ fontSize: 13, color: 'var(--text-muted)', paddingLeft: 12, borderLeft: '2px solid var(--border)' }}>
                  {n}
                </p>
              ))}
            </div>
          </div>
        )}

      {/* ── PIN Reset Modal ── */}
      {resetModal && (
        <div className="modal-overlay" onClick={e => { if (e.target === e.currentTarget) setResetModal(null) }}>
          <div className="modal fade-in">
            <h2 style={{ fontFamily: 'var(--font-heading)', fontSize: 28, marginBottom: 6 }}>Reset PIN</h2>
            <p style={{ color: 'var(--text-muted)', fontSize: 14, marginBottom: 24 }}>
              Set a new PIN for <span style={{ color: 'var(--accent)', fontWeight: 600 }}>{resetModal.username}</span>
            </p>
            <PinInput value={newPin} onChange={setNewPin} disabled={resetLoading} />
            {resetMsg && (
              <p className="info-msg mt-12" style={{ color: resetMsg.includes('success') ? 'var(--accent)' : 'var(--red)' }}>
                {resetMsg}
              </p>
            )}
            <div style={{ display: 'flex', gap: 8, marginTop: 24 }}>
              <button className="btn btn-secondary" onClick={() => setResetModal(null)} disabled={resetLoading}>
                Cancel
              </button>
              <button className="btn btn-primary" onClick={resetPin} disabled={resetLoading}>
                {resetLoading ? <span className="spinner" /> : 'Save PIN'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
