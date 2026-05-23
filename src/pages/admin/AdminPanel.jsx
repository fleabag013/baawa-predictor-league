import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { collection, getDocs, doc, updateDoc, orderBy, query, getDoc } from 'firebase/firestore'
import { db } from '../../firebase'
import { useAuth } from '../../contexts/AuthContext'
import PinInput from '../../components/PinInput'
import { syncFixtures, syncResults } from '../../services/matches'

export default function AdminPanel() {
  const { adminLogout } = useAuth()
  const nav = useNavigate()

  const [tab, setTab] = useState('players')

  // ── Players state ──
  const [users, setUsers]     = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState('')

  // ── PIN reset modal state ──
  const [resetModal, setResetModal]     = useState(null)
  const [newPin, setNewPin]             = useState('')
  const [resetLoading, setResetLoading] = useState(false)
  const [resetMsg, setResetMsg]         = useState('')

  // ── Fixtures sync state ──
  const [syncing, setSyncing]           = useState(false)
  const [syncMsg, setSyncMsg]           = useState('')
  const [fixturesCache, setFixturesCache] = useState(null)

  // ── Results sync state ──
  const [syncingResults, setSyncingResults]   = useState(false)
  const [syncResultsMsg, setSyncResultsMsg]   = useState('')
  const [resultsCache, setResultsCache]       = useState(null)

  // ── Data fetchers ──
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

  const fetchCacheDocs = useCallback(async () => {
    try {
      const [fSnap, rSnap] = await Promise.all([
        getDoc(doc(db, 'cache', 'fixtures_2026')),
        getDoc(doc(db, 'cache', 'results_2026')),
      ])
      setFixturesCache(fSnap.exists() ? fSnap.data() : null)
      setResultsCache(rSnap.exists()  ? rSnap.data()  : null)
    } catch {
      // non-critical — just won't show last-sync info
    }
  }, [])

  useEffect(() => { fetchUsers(); fetchCacheDocs() }, [fetchUsers, fetchCacheDocs])

  // ── Sync handlers ──
  async function handleSyncFixtures() {
    setSyncing(true)
    setSyncMsg('')
    try {
      const { added, total } = await syncFixtures()
      setSyncMsg(`✓ Done — ${total} fixtures found, ${added} new added to Firestore.`)
      await fetchCacheDocs()
    } catch (err) {
      setSyncMsg(`Error: ${err.message ?? 'Sync failed.'}`)
    } finally {
      setSyncing(false)
    }
  }

  async function handleSyncResults() {
    setSyncingResults(true)
    setSyncResultsMsg('')
    try {
      const { updated, checked } = await syncResults()
      setSyncResultsMsg(`✓ Done — checked ${checked} match${checked !== 1 ? 'es' : ''}, updated ${updated}.`)
      await fetchCacheDocs()
    } catch (err) {
      setSyncResultsMsg(`Error: ${err.message ?? 'Sync failed.'}`)
    } finally {
      setSyncingResults(false)
    }
  }

  // ── Player actions ──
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

  // ── Shared styles ──
  const syncCard = {
    background: 'var(--bg)', border: '1px solid var(--border)',
    borderRadius: 10, padding: '12px 16px', marginBottom: 20,
    display: 'flex', flexDirection: 'column', gap: 4,
  }

  function SyncResult({ msg }) {
    if (!msg) return null
    const isErr = msg.startsWith('Error')
    return (
      <p style={{
        marginTop: 14, fontSize: 13, lineHeight: 1.6,
        color: isErr ? 'var(--red)' : 'var(--accent)',
        padding: '10px 14px',
        background: isErr ? 'rgba(255,23,68,0.06)' : 'rgba(0,230,118,0.06)',
        border: `1px solid ${isErr ? 'rgba(255,23,68,0.2)' : 'rgba(0,230,118,0.2)'}`,
        borderRadius: 8,
      }}>
        {msg}
      </p>
    )
  }

  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingTop: 32, paddingBottom: 40 }}>
      <div style={{ width: '100%', maxWidth: 700 }}>

        {/* ── Header ── */}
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

        {/* ── Tabs ── */}
        <div className="tabs">
          <button className={`tab${tab === 'players'  ? ' active' : ''}`} onClick={() => setTab('players')}>
            Players ({users.length})
          </button>
          <button className={`tab${tab === 'fixtures' ? ' active' : ''}`} onClick={() => setTab('fixtures')}>
            Fixtures
          </button>
          <button className={`tab${tab === 'stats'    ? ' active' : ''}`} onClick={() => setTab('stats')}>
            Stats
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

        {/* ── Fixtures tab ── */}
        {tab === 'fixtures' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>

            {/* Sync Fixtures card */}
            <div className="card">
              <h3 style={{ fontFamily: 'var(--font-heading)', fontSize: 22, marginBottom: 4 }}>
                Sync Fixtures
              </h3>
              <p style={{ color: 'var(--text-muted)', fontSize: 13, marginBottom: 20, lineHeight: 1.6 }}>
                Fetches all World Cup 2026 fixtures from API-Football (league=1, season=2026) and writes
                new ones to the <code style={{ color: 'var(--accent)', fontSize: 12 }}>matches</code> collection.
                Already-synced fixtures are skipped to save quota.
              </p>

              {/* Last fixtures sync info */}
              {fixturesCache && (
                <div style={syncCard}>
                  <p style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                    Last Fixture Sync
                  </p>
                  <p style={{ fontWeight: 600 }}>
                    {fixturesCache.count ?? '—'} fixtures total · {fixturesCache.added ?? '—'} added
                  </p>
                  <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {fixturesCache.lastFetched
                      ? fixturesCache.lastFetched.toDate().toLocaleString('en-IN')
                      : 'Never'}
                  </p>
                </div>
              )}

              <button className="btn btn-primary" onClick={handleSyncFixtures} disabled={syncing}>
                {syncing ? <><span className="spinner" /> Syncing fixtures…</> : '⚡ Sync Fixtures'}
              </button>
              <SyncResult msg={syncMsg} />
            </div>

            {/* Sync Results card */}
            <div className="card">
              <h3 style={{ fontFamily: 'var(--font-heading)', fontSize: 22, marginBottom: 4 }}>
                Sync Results
              </h3>
              <p style={{ color: 'var(--text-muted)', fontSize: 13, marginBottom: 20, lineHeight: 1.6 }}>
                Checks all matches whose kickoff + 105 minutes has passed and updates their scores
                in Firestore. Only fetches matches that aren't already marked as finished.
              </p>

              {/* Last results sync info */}
              {resultsCache && (
                <div style={syncCard}>
                  <p style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                    Last Results Sync
                  </p>
                  <p style={{ fontWeight: 600 }}>
                    {resultsCache.checked ?? '—'} checked · {resultsCache.updated ?? '—'} updated
                  </p>
                  <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {resultsCache.lastFetched
                      ? resultsCache.lastFetched.toDate().toLocaleString('en-IN')
                      : 'Never'}
                  </p>
                </div>
              )}

              <button className="btn btn-gold" onClick={handleSyncResults} disabled={syncingResults}>
                {syncingResults ? <><span className="spinner" /> Syncing results…</> : '🏁 Sync Results'}
              </button>
              <SyncResult msg={syncResultsMsg} />
            </div>

            {/* API quota reminder */}
            <div style={{
              border: '1px solid rgba(255,214,0,0.2)', background: 'rgba(255,214,0,0.05)',
              borderRadius: 10, padding: '12px 16px',
            }}>
              <p style={{ fontSize: 12, fontWeight: 700, color: 'var(--gold)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                ⚠️ API Quota — Free tier: 100 requests/day
              </p>
              {[
                'Sync Fixtures uses 1 request for all 80+ matches.',
                'Sync Results uses 1 request per unfinished match — use sparingly.',
                'Players only read from Firestore — no API calls on page load.',
                'Set VITE_FOOTBALL_API_KEY in .env before syncing.',
              ].map((n, i) => (
                <p key={i} style={{ fontSize: 12, color: 'var(--text-muted)', paddingLeft: 10, borderLeft: '2px solid rgba(255,214,0,0.3)', marginBottom: 6 }}>
                  {n}
                </p>
              ))}
            </div>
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
