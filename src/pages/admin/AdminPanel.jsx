import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { collection, getDocs, doc, updateDoc, deleteDoc, orderBy, query, getDoc } from 'firebase/firestore'
import { db } from '../../firebase'
import { useAuth } from '../../contexts/AuthContext'
import PinInput from '../../components/PinInput'
import Logo from '../../components/Logo'
import { syncFixtures, syncResults, syncTestMatches, removeTestMatches, TESTING_MODE } from '../../services/matches'
import { calculateAllScores, calculateBonusScores, countPredictions } from '../../services/predictions'
import { syncSquads } from '../../services/squads'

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

  // ── Remove player modal state ──
  const [removeModal, setRemoveModal]   = useState(null) // user object
  const [removing, setRemoving]         = useState(false)
  const [removeMsg, setRemoveMsg]       = useState('')

  // ── Fixtures sync state ──
  const [syncing, setSyncing]           = useState(false)
  const [syncMsg, setSyncMsg]           = useState('')
  const [fixturesCache, setFixturesCache] = useState(null)

  // ── Results sync state ──
  const [syncingResults, setSyncingResults]   = useState(false)
  const [syncResultsMsg, setSyncResultsMsg]   = useState('')
  const [resultsCache, setResultsCache]       = useState(null)

  // ── Squads sync state ──
  const [syncingSquads, setSyncingSquads]     = useState(false)
  const [syncSquadsMsg, setSyncSquadsMsg]     = useState('')
  const [squadsCache, setSquadsCache]         = useState(null)

  // ── Test data state ──
  const [syncingTest,   setSyncingTest]   = useState(false)
  const [syncTestMsg,   setSyncTestMsg]   = useState('')
  const [removingTest,  setRemovingTest]  = useState(false)
  const [removeTestMsg, setRemoveTestMsg] = useState('')

  // ── Scoring state ──
  const [scoring,     setScoring]     = useState(false)
  const [scoringMsg,  setScoringMsg]  = useState('')
  const [predCount,   setPredCount]   = useState(null)
  // Bonus scoring
  const [bonusWinner,     setBonusWinner]     = useState('')
  const [bonusTopScorers, setBonusTopScorers] = useState('')
  const [bonusScoring,    setBonusScoring]    = useState(false)
  const [bonusScoringMsg, setBonusScoringMsg] = useState('')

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
      const [fSnap, rSnap, sSnap] = await Promise.all([
        getDoc(doc(db, 'cache', 'fixtures_2026')),
        getDoc(doc(db, 'cache', 'results_2026')),
        getDoc(doc(db, 'cache', 'squads_2026')),
      ])
      setFixturesCache(fSnap.exists() ? fSnap.data() : null)
      setResultsCache(rSnap.exists()  ? rSnap.data()  : null)
      setSquadsCache(sSnap.exists()   ? sSnap.data()  : null)
    } catch {
      // non-critical — just won't show last-sync info
    }
  }, [])

  // Load prediction count on mount
  useEffect(() => {
    countPredictions().then(n => setPredCount(n)).catch(() => {})
  }, [])

  useEffect(() => { fetchUsers(); fetchCacheDocs() }, [fetchUsers, fetchCacheDocs])

  // ── Sync helpers ──
  // Wraps any Firestore operation with a 30s timeout and a clear error for the
  // "Firestore API not enabled" case (permission-denied / API disabled).
  function withFirestoreTimeout(promise, label = 'Operation') {
    const timeout = new Promise((_, reject) =>
      setTimeout(() => reject(new Error(
        `${label} timed out (30 s). Firestore may not be enabled — ` +
        'go to console.firebase.google.com → your project → Firestore → Create database.'
      )), 30_000)
    )
    return Promise.race([promise, timeout])
  }

  // ── Sync handlers ──
  async function handleSyncFixtures() {
    setSyncing(true)
    setSyncMsg('')
    try {
      const { added, total } = await withFirestoreTimeout(syncFixtures(), 'Sync Fixtures')
      setSyncMsg(`✓ Done — ${total} fixtures found, ${added} written to Firestore.`)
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
      const { updated, checked } = await withFirestoreTimeout(syncResults(), 'Sync Results')
      setSyncResultsMsg(`✓ Done — checked ${checked} match${checked !== 1 ? 'es' : ''}, updated ${updated}.`)
      await fetchCacheDocs()
    } catch (err) {
      setSyncResultsMsg(`Error: ${err.message ?? 'Sync failed.'}`)
    } finally {
      setSyncingResults(false)
    }
  }

  async function handleSyncSquads() {
    setSyncingSquads(true)
    setSyncSquadsMsg('')
    try {
      const { total } = await withFirestoreTimeout(syncSquads(), 'Sync Squads')
      setSyncSquadsMsg(`✓ Done — ${total} players written to Firestore.`)
      await fetchCacheDocs()
    } catch (err) {
      setSyncSquadsMsg(`Error: ${err.message ?? 'Sync failed.'}`)
    } finally {
      setSyncingSquads(false)
    }
  }

  // ── Test data handlers ──
  async function handleSyncTestMatches() {
    setSyncingTest(true)
    setSyncTestMsg('')
    try {
      const { added } = await withFirestoreTimeout(syncTestMatches(), 'Sync Test Matches')
      setSyncTestMsg(
        added > 0
          ? `✓ Done — ${added} Premier League fixture${added !== 1 ? 's' : ''} written as test data (MD1, kickoff +2 h).`
          : '⚠️ No Premier League fixtures found for today.'
      )
    } catch (err) {
      setSyncTestMsg(`Error: ${err.message ?? 'Sync failed.'}`)
    } finally {
      setSyncingTest(false)
    }
  }

  async function handleRemoveTestMatches() {
    setRemovingTest(true)
    setRemoveTestMsg('')
    try {
      const { removed } = await withFirestoreTimeout(removeTestMatches(), 'Remove Test Matches')
      setRemoveTestMsg(`✓ Done — ${removed} test match${removed !== 1 ? 'es' : ''} removed from Firestore.`)
    } catch (err) {
      setRemoveTestMsg(`Error: ${err.message ?? 'Remove failed.'}`)
    } finally {
      setRemovingTest(false)
    }
  }

  // ── Score calculation handlers ──
  async function handleCalculateScores() {
    setScoring(true)
    setScoringMsg('')
    try {
      const { updated, skipped } = await calculateAllScores()
      const n = await countPredictions()
      setPredCount(n)
      setScoringMsg(`✓ Done — ${updated} prediction${updated !== 1 ? 's' : ''} updated${skipped ? `, ${skipped} match${skipped !== 1 ? 'es' : ''} skipped (no score yet)` : ''}.`)
    } catch (err) {
      setScoringMsg(`Error: ${err.message ?? 'Calculation failed.'}`)
    } finally {
      setScoring(false)
    }
  }

  async function handleBonusScores() {
    if (!bonusWinner.trim()) { setBonusScoringMsg('Enter the actual World Cup winner.'); return }
    setBonusScoring(true)
    setBonusScoringMsg('')
    try {
      const topScorers = bonusTopScorers.split(',').map(s => s.trim()).filter(Boolean)
      const { updated } = await calculateBonusScores(bonusWinner.trim(), topScorers)
      setBonusScoringMsg(`✓ Done — ${updated} bonus prediction${updated !== 1 ? 's' : ''} updated.`)
    } catch (err) {
      setBonusScoringMsg(`Error: ${err.message ?? 'Calculation failed.'}`)
    } finally {
      setBonusScoring(false)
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

  async function removePlayer() {
    if (!removeModal) return
    setRemoving(true)
    setRemoveMsg('')
    try {
      await withFirestoreTimeout(
        deleteDoc(doc(db, 'users', removeModal.id)),
        'Remove Player'
      )
      setUsers(prev => prev.filter(u => u.id !== removeModal.id))
      setRemoveModal(null)
    } catch (err) {
      const msg = err?.message ?? ''
      setRemoveMsg(
        msg.includes('timed out')
          ? 'Timed out — check Firestore security rules allow deletes on the users collection.'
          : msg.includes('permission')
          ? 'Permission denied — Firestore rules are blocking this delete.'
          : 'Failed to remove player.'
      )
    } finally {
      setRemoving(false)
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

  const paid         = users.filter(u => u.paid)
  const pending      = users.filter(u => !u.paid)
  const totalPrize   = paid.length * 500
  const adminFee     = Math.floor(totalPrize * 0.1)
  const distributable = totalPrize - adminFee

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
        background: isErr ? 'rgba(255,23,68,0.06)' : 'rgba(196,122,58,0.06)',
        border: `1px solid ${isErr ? 'rgba(255,23,68,0.2)' : 'rgba(196,122,58,0.2)'}`,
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
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Logo variant="icon" height={46} style={{ display: 'block' }} />
            <div style={{ width: 1, height: 28, background: 'var(--border)', margin: '0 4px' }} />
            <h1 style={{ fontFamily: 'var(--font-heading)', fontSize: 28, fontWeight: 700, color: 'var(--text)', lineHeight: 1 }}>Admin Panel</h1>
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

        {/* ── Testing mode warning ── */}
        {TESTING_MODE && (
          <div style={{
            background: 'rgba(255,23,68,0.07)',
            border: '1px solid rgba(255,23,68,0.35)',
            borderRadius: 10, padding: '12px 16px', marginBottom: 20,
            display: 'flex', alignItems: 'center', gap: 10,
          }}>
            <span style={{ fontSize: 18 }}>⚠️</span>
            <div>
              <p style={{ fontSize: 13, fontWeight: 700, color: 'var(--red)', marginBottom: 2 }}>
                TESTING MODE ON — World Cup matches hidden
              </p>
              <p style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                Only <code style={{ color: 'var(--red)', fontSize: 11 }}>isTest: true</code> matches
                are visible to players. Set{' '}
                <code style={{ color: 'var(--red)', fontSize: 11 }}>TESTING_MODE = false</code>{' '}
                in <code style={{ fontSize: 11, color: 'var(--text-muted)' }}>src/services/matches.js</code>{' '}
                before deployment.
              </p>
            </div>
          </div>
        )}

        {/* ── Tabs ── */}
        <div className="tabs">
          <button className={`tab${tab === 'players'  ? ' active' : ''}`} onClick={() => setTab('players')}>
            Players ({users.length})
          </button>
          <button className={`tab${tab === 'fixtures' ? ' active' : ''}`} onClick={() => setTab('fixtures')}>
            Fixtures
          </button>
          <button className={`tab${tab === 'scoring'  ? ' active' : ''}`} onClick={() => setTab('scoring')}>
            Scoring
          </button>
          <button className={`tab${tab === 'stats'    ? ' active' : ''}`} onClick={() => setTab('stats')}>
            Stats
          </button>
          <button className={`tab${tab === 'testing'  ? ' active' : ''}`} onClick={() => setTab('testing')}>
            Testing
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
                            <button
                              className="btn btn-danger"
                              style={{ width: 'auto', padding: '6px 14px', fontSize: 12 }}
                              onClick={() => { setRemoveModal(u); setRemoveMsg('') }}
                            >
                              Remove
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
                Fetches all FIFA World Cup 2026 fixtures from football-data.org and writes
                new ones to the <code style={{ color: 'var(--accent)', fontSize: 12 }}>matches</code> collection.
                Already-synced fixtures are skipped to save API quota.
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

            {/* Sync Squads card */}
            <div className="card">
              <h3 style={{ fontFamily: 'var(--font-heading)', fontSize: 22, marginBottom: 4 }}>
                Sync Squads
              </h3>
              <p style={{ color: 'var(--text-muted)', fontSize: 13, marginBottom: 20, lineHeight: 1.6 }}>
                Fetches all 48 WC 2026 team squads from football-data.org and caches every player
                in the <code style={{ color: 'var(--accent)', fontSize: 12 }}>players</code> collection.
                Enables the searchable Top Scorer dropdown in Bonus Picks. Run once after squads are confirmed.
              </p>

              {squadsCache && (
                <div style={syncCard}>
                  <p style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                    Last Squad Sync
                  </p>
                  <p style={{ fontWeight: 600 }}>
                    {squadsCache.total ?? '—'} players · {squadsCache.teamCount ?? '—'} teams
                  </p>
                  <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {squadsCache.lastFetched
                      ? squadsCache.lastFetched.toDate().toLocaleString('en-IN')
                      : 'Never'}
                  </p>
                </div>
              )}

              <button className="btn btn-secondary" onClick={handleSyncSquads} disabled={syncingSquads}>
                {syncingSquads ? <><span className="spinner" /> Syncing squads…</> : '👥 Sync Squads'}
              </button>
              <SyncResult msg={syncSquadsMsg} />
            </div>

            {/* API quota reminder */}
            <div style={{
              border: '1px solid rgba(212,147,74,0.2)', background: 'rgba(212,147,74,0.05)',
              borderRadius: 10, padding: '12px 16px',
            }}>
              <p style={{ fontSize: 12, fontWeight: 700, color: 'var(--gold)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                ⚠️ API Quota — Free tier: 100 requests/day
              </p>
              {[
                'Sync Fixtures uses 1 request for all 104 WC2026 matches.',
                'Sync Squads uses 1 request for all 48 team squads.',
                'Sync Results uses 1 request per unfinished match — use sparingly.',
                'Players only read from Firestore — no API calls on page load.',
                'Set VITE_FOOTBALL_API_KEY in .env before syncing.',
              ].map((n, i) => (
                <p key={i} style={{ fontSize: 12, color: 'var(--text-muted)', paddingLeft: 10, borderLeft: '2px solid rgba(212,147,74,0.3)', marginBottom: 6 }}>
                  {n}
                </p>
              ))}
            </div>
          </div>
        )}

        {/* ── Scoring tab ── */}
        {tab === 'scoring' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>

            {/* Match score calculation */}
            <div className="card">
              <h3 style={{ fontFamily: 'var(--font-heading)', fontSize: 22, marginBottom: 4 }}>
                Calculate Match Scores
              </h3>
              <p style={{ color: 'var(--text-muted)', fontSize: 13, marginBottom: 16, lineHeight: 1.6 }}>
                Reads every finished match from Firestore, calculates points for all predictions
                (correct outcome + exact score bonus + joker multiplier), and writes the result
                back. Safe to run multiple times — points are always recalculated from scratch.
              </p>

              {/* Scoring rules quick-ref */}
              <div style={{
                background: 'var(--bg)', border: '1px solid var(--border)',
                borderRadius: 8, padding: '10px 14px', marginBottom: 16, fontSize: 12,
              }}>
                {[
                  'MD1/2/3: 3 pts correct outcome, +2 exact score',
                  'R32: 4 pts · R16: 5 pts · QF: 7 pts · SF/3rd: 10 pts · Final: 15 pts',
                  'Joker: doubles total points for that match',
                ].map((line, i) => (
                  <p key={i} style={{
                    color: 'var(--text-muted)', paddingLeft: 10,
                    borderLeft: '2px solid var(--border)', marginBottom: i < 2 ? 6 : 0,
                  }}>
                    {line}
                  </p>
                ))}
              </div>

              {predCount !== null && (
                <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14 }}>
                  {predCount} total prediction{predCount !== 1 ? 's' : ''} in Firestore
                </p>
              )}

              <button className="btn btn-primary" onClick={handleCalculateScores} disabled={scoring}>
                {scoring ? <><span className="spinner" /> Calculating…</> : '🧮 Calculate All Scores'}
              </button>
              <SyncResult msg={scoringMsg} />
            </div>

            {/* Bonus prediction scoring */}
            <div className="card">
              <h3 style={{ fontFamily: 'var(--font-heading)', fontSize: 22, marginBottom: 4 }}>
                Award Bonus Points
              </h3>
              <p style={{ color: 'var(--text-muted)', fontSize: 13, marginBottom: 16, lineHeight: 1.6 }}>
                Run after the tournament ends. Enter the actual World Cup winner and top scorer(s)
                to award 15 pts (winner) and 10 pts (top scorer) to correct bonus predictions.
              </p>

              <div className="input-group">
                <label className="input-label">Actual World Cup Winner</label>
                <input
                  className="input"
                  type="text"
                  placeholder="e.g. Brazil"
                  value={bonusWinner}
                  onChange={e => setBonusWinner(e.target.value)}
                />
              </div>

              <div className="input-group">
                <label className="input-label">Golden Boot Winner(s) — comma-separated if tied</label>
                <input
                  className="input"
                  type="text"
                  placeholder="e.g. Erling Haaland, Kylian Mbappé"
                  value={bonusTopScorers}
                  onChange={e => setBonusTopScorers(e.target.value)}
                />
                <p style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                  Names are matched case-insensitively. All tied top scorers earn 10 pts.
                </p>
              </div>

              <button className="btn btn-gold" onClick={handleBonusScores} disabled={bonusScoring}>
                {bonusScoring ? <><span className="spinner" /> Awarding…</> : '🏆 Award Bonus Points'}
              </button>
              <SyncResult msg={bonusScoringMsg} />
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
                <div className="stat-value" style={{ color: 'var(--gold)' }}>₹{distributable.toLocaleString('en-IN')}</div>
                <div className="stat-label">Prize Pool</div>
              </div>
              <div className="stat-card">
                <div className="stat-value" style={{ color: 'var(--text-muted)', fontSize: 22 }}>₹{adminFee.toLocaleString('en-IN')}</div>
                <div className="stat-label">Admin Fee (10%)</div>
              </div>
              <div className="stat-card">
                <div className="stat-value" style={{ color: 'var(--accent)', fontSize: 28 }}>
                  {predCount ?? '—'}
                </div>
                <div className="stat-label">Predictions</div>
              </div>
            </div>

            <div className="card">
              <h3 style={{ fontFamily: 'var(--font-heading)', fontSize: 22, marginBottom: 8 }}>Prize Breakdown</h3>

              {/* Pool summary */}
              <div style={{
                background: 'var(--bg)', border: '1px solid var(--border)',
                borderRadius: 8, padding: '10px 14px', marginBottom: 14,
                display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13,
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Total Pool</span>
                  <span style={{ fontWeight: 600 }}>₹{totalPrize.toLocaleString('en-IN')}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Admin Fee (10%)</span>
                  <span style={{ color: 'var(--text-muted)' }}>–₹{adminFee.toLocaleString('en-IN')}</span>
                </div>
                <div style={{ height: 1, background: 'var(--border)', margin: '4px 0' }} />
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ fontWeight: 700 }}>Distributable (90%)</span>
                  <span style={{ color: 'var(--gold)', fontWeight: 700 }}>₹{distributable.toLocaleString('en-IN')}</span>
                </div>
              </div>

              {/* Per-place breakdown */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {[
                  { label: '🥇 1st Place',     pct: 50 },
                  { label: '🥈 2nd Place',     pct: 25 },
                  { label: '🥉 3rd Place',     pct: 15 },
                  { label: '🎭 Last Place',    pct: 10, mystery: true },
                ].map(p => (
                  <div key={p.label} style={{
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    padding: '10px 14px', background: 'var(--bg)', borderRadius: 8,
                    border: `1px solid ${p.mystery ? 'rgba(212,147,74,0.15)' : 'var(--border)'}`,
                  }}>
                    <div>
                      <span style={{ fontSize: 14 }}>{p.label}</span>
                      {p.mystery && (
                        <span style={{ fontSize: 11, color: 'var(--text-muted)', marginLeft: 6 }}>(Mystery Prize)</span>
                      )}
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <span style={{ color: p.mystery ? 'var(--text-muted)' : 'var(--gold)', fontWeight: 700 }}>
                        ₹{Math.floor(distributable * p.pct / 100).toLocaleString('en-IN')}
                      </span>
                      <span style={{ color: 'var(--text-muted)', fontSize: 12, marginLeft: 6 }}>({p.pct}%)</span>
                    </div>
                  </div>
                ))}
              </div>

              <p style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 12, textAlign: 'center' }}>
                Based on {paid.length} paid player{paid.length !== 1 ? 's' : ''} × ₹500 — 10% admin fee applied
              </p>
            </div>
          </>
        )}

        {/* ── Testing tab ── */}
        {tab === 'testing' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>

            {/* Warning banner */}
            <div style={{
              border: '1px solid rgba(255,23,68,0.25)',
              background: 'rgba(255,23,68,0.05)',
              borderRadius: 10, padding: '14px 16px',
            }}>
              <p style={{ fontSize: 12, fontWeight: 700, color: 'var(--red)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                ⚠️ Test Data Only
              </p>
              {[
                'Test matches are tagged isTest: true and can be removed cleanly with the button below.',
                'They are written to MD1 (group stage) with kickoff set to now + 2 hours — the 60-min lock will not trigger.',
                'Doc IDs are prefixed test_ so they never collide with real World Cup match IDs.',
                'Remove all test data before going live. Do not run Score Calculation against test matches.',
              ].map((line, i) => (
                <p key={i} style={{ fontSize: 12, color: 'var(--text-muted)', paddingLeft: 10, borderLeft: '2px solid rgba(255,23,68,0.25)', marginBottom: i < 3 ? 6 : 0 }}>
                  {line}
                </p>
              ))}
            </div>

            {/* Sync Test Matches */}
            <div className="card">
              <h3 style={{ fontFamily: 'var(--font-heading)', fontSize: 22, marginBottom: 4 }}>
                Sync Test Matches
              </h3>
              <p style={{ color: 'var(--text-muted)', fontSize: 13, marginBottom: 20, lineHeight: 1.6 }}>
                Fetches today's Premier League fixtures from football-data.org and writes them to
                the <code style={{ color: 'var(--accent)', fontSize: 12 }}>matches</code> collection
                as <code style={{ color: 'var(--accent)', fontSize: 12 }}>MD1</code> test data.
                Kickoff times are set to <strong>now + 2 hours</strong> so predictions and joker
                placement can be tested freely without hitting the lock window.
              </p>
              <button className="btn btn-primary" onClick={handleSyncTestMatches} disabled={syncingTest}>
                {syncingTest ? <><span className="spinner" /> Syncing…</> : '🧪 Sync Test Matches'}
              </button>
              <SyncResult msg={syncTestMsg} />
            </div>

            {/* Remove Test Matches */}
            <div className="card">
              <h3 style={{ fontFamily: 'var(--font-heading)', fontSize: 22, marginBottom: 4 }}>
                Remove Test Matches
              </h3>
              <p style={{ color: 'var(--text-muted)', fontSize: 13, marginBottom: 20, lineHeight: 1.6 }}>
                Deletes every document in the <code style={{ color: 'var(--accent)', fontSize: 12 }}>matches</code> collection
                where <code style={{ color: 'var(--accent)', fontSize: 12 }}>isTest === true</code>.
                This cleanly removes all test data added by the button above and does not touch
                any real World Cup fixtures.
              </p>
              <button className="btn btn-danger" onClick={handleRemoveTestMatches} disabled={removingTest}>
                {removingTest ? <><span className="spinner" /> Removing…</> : '🗑 Remove Test Matches'}
              </button>
              <SyncResult msg={removeTestMsg} />
            </div>

          </div>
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

      {/* ── Remove player confirmation modal ── */}
      {removeModal && (
        <div className="modal-overlay" onClick={e => { if (e.target === e.currentTarget) { setRemoveModal(null); setRemoveMsg('') } }}>
          <div className="modal fade-in">
            <p style={{ fontSize: 32, marginBottom: 12, textAlign: 'center' }}>🗑️</p>
            <h2 style={{ fontFamily: 'var(--font-heading)', fontSize: 26, marginBottom: 8, textAlign: 'center' }}>
              Remove Player
            </h2>
            <p style={{ color: 'var(--text-muted)', fontSize: 14, marginBottom: 6, textAlign: 'center' }}>
              Remove <span style={{ color: 'var(--red)', fontWeight: 700 }}>{removeModal.username}</span> from the league?
            </p>
            <p style={{ color: 'var(--text-muted)', fontSize: 12, marginBottom: 24, textAlign: 'center', lineHeight: 1.5 }}>
              This deletes their account. Their predictions will remain in the database but won't appear on the leaderboard.
            </p>
            {removeMsg && (
              <p className="error-msg mb-16">{removeMsg}</p>
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                className="btn btn-secondary"
                onClick={() => { setRemoveModal(null); setRemoveMsg('') }}
                disabled={removing}
              >
                Cancel
              </button>
              <button
                className="btn btn-danger"
                onClick={removePlayer}
                disabled={removing}
                style={{ flex: 1 }}
              >
                {removing ? <span className="spinner" /> : `Remove ${removeModal.username}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
