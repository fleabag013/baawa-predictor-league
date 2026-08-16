import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import BaawaHeader from '../../components/BaawaHeader'
import { getLeagues, getLeagueMatches } from '../../services/predictions'
import {
  listEntries, setPaid, setAdmin, setEntryFee, setLeagueStatus,
  correctScore, rescore, publishPicks, getPickStatus, getPayouts,
} from '../../services/admin'

/**
 * Admin panel.
 *
 * No separate admin password. The World Cup gated this behind a passphrase kept
 * in localStorage, which protected the screen but not the data — the writes
 * themselves went through a service-role endpoint that would have obeyed anyone
 * who found it. Here the screen is open and the DATABASE refuses non-admins, so
 * the security is in the same place as the truth.
 */

const TABS = ['Players', 'Results', 'League', 'Payouts']

export default function AdminPanel() {
  const nav = useNavigate()
  const { profile } = useAuth()

  const [tab,      setTab]      = useState('Players')
  const [leagues,  setLeagues]  = useState([])
  const [leagueId, setLeagueId] = useState(null)
  const [busy,     setBusy]     = useState(false)
  const [notice,   setNotice]   = useState('')
  const [error,    setError]    = useState('')

  useEffect(() => {
    getLeagues().then(ls => {
      setLeagues(ls)
      setLeagueId(prev => prev ?? ls.find(l => l.status === 'active')?.id ?? ls[0]?.id ?? null)
    }).catch(e => setError(e.message))
  }, [])

  const run = useCallback(async (fn, msg) => {
    setBusy(true); setError(''); setNotice('')
    try { const r = await fn(); setNotice(typeof msg === 'function' ? msg(r) : msg) }
    catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }, [])

  if (profile && !profile.is_admin) {
    return (
      <Shell nav={nav}>
        <Card>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: 0 }}>
            This page is for admins. Nothing here would work for you anyway — the
            database refuses the writes, not just the screen.
          </p>
        </Card>
      </Shell>
    )
  }

  const league = leagues.find(l => l.id === leagueId)

  return (
    <Shell nav={nav}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        <select className="input" value={leagueId ?? ''} style={{ flex: 1, minWidth: 160 }}
          onChange={e => setLeagueId(Number(e.target.value))}>
          {leagues.map(l => (
            <option key={l.id} value={l.id}>{l.sequence}. {l.name} (GW{l.first_gw}-{l.last_gw})</option>
          ))}
        </select>
      </div>

      <div style={{ display: 'flex', gap: 6, marginBottom: 16, overflowX: 'auto' }}>
        {TABS.map(t => (
          <button key={t} onClick={() => setTab(t)}
            style={{
              padding: '6px 14px', borderRadius: 20, fontSize: 12, fontWeight: 600,
              whiteSpace: 'nowrap', cursor: 'pointer',
              border: `1px solid ${tab === t ? 'var(--clay)' : 'var(--border)'}`,
              background: tab === t ? 'var(--clay-bg)' : 'var(--card)',
              color: tab === t ? 'var(--clay)' : 'var(--text-muted)',
            }}>{t}</button>
        ))}
      </div>

      {notice && <Banner tone="ok">{notice}</Banner>}
      {error  && <Banner tone="bad">{error}</Banner>}

      {leagueId && tab === 'Players' && <PlayersTab leagueId={leagueId} run={run} busy={busy} />}
      {leagueId && tab === 'Results' && <ResultsTab leagueId={leagueId} run={run} busy={busy} />}
      {leagueId && tab === 'League'  && <LeagueTab  league={league} run={run} busy={busy} />}
      {leagueId && tab === 'Payouts' && <PayoutsTab leagueId={leagueId} />}
    </Shell>
  )
}

// ── Players ──────────────────────────────────────────────────────────────────

function PlayersTab({ leagueId, run, busy }) {
  const [rows, setRows]   = useState([])
  const [chase, setChase] = useState([])
  const reload = useCallback(() => {
    listEntries(leagueId).then(setRows).catch(() => {})
    getPickStatus(leagueId).then(setChase).catch(() => {})
  }, [leagueId])
  useEffect(reload, [reload])

  const owing = chase.filter(c => c.picks_left > 0)

  return (
    <>
      <Card>
        <H>Entries — {rows.length}, {rows.filter(r => r.paid).length} paid</H>
        <p style={{ fontSize: 11, color: 'var(--text-muted)', margin: '0 0 12px' }}>
          Only paid entries count towards the pot and are eligible for payouts. Mark
          everyone paid before a league starts, or the money order and the public
          leaderboard can disagree.
        </p>
        {rows.map(r => (
          <div key={r.entryId} style={{
            display: 'flex', alignItems: 'center', gap: 8, padding: '8px 0',
            borderTop: '1px solid var(--border)',
          }}>
            <span style={{ flex: 1, fontSize: 13 }}>
              {r.username}
              {r.isAdmin && <span style={{ fontSize: 10, color: 'var(--gold)', marginLeft: 6 }}>admin</span>}
              {r.fullName && <span style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block' }}>{r.fullName}</span>}
            </span>
            <button className="nav-btn" disabled={busy}
              onClick={() => run(async () => { await setPaid(r.entryId, !r.paid); reload() },
                                 `${r.username} marked ${r.paid ? 'unpaid' : 'paid'}`)}
              style={{ fontSize: 11, color: r.paid ? 'var(--pine)' : 'var(--text-muted)' }}>
              {r.paid ? '✓ paid' : 'mark paid'}
            </button>
            <button className="nav-btn" disabled={busy}
              onClick={() => run(async () => { await setAdmin(r.playerId, !r.isAdmin); reload() },
                                 `${r.username} ${r.isAdmin ? 'is no longer an admin' : 'is now an admin'}`)}
              style={{ fontSize: 11 }}>
              {r.isAdmin ? 'demote' : 'make admin'}
            </button>
          </div>
        ))}
      </Card>

      <Card>
        <H>Still to pick</H>
        {owing.length === 0
          ? <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: 0 }}>Everyone is up to date.</p>
          : owing.map(c => (
              <div key={`${c.player_id}-${c.gameweek}`} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '5px 0' }}>
                <span>{c.username}</span>
                <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--gold)' }}>
                  GW{c.gameweek} · {c.picks_left} left
                </span>
              </div>
            ))}
      </Card>
    </>
  )
}

// ── Results ──────────────────────────────────────────────────────────────────

function ResultsTab({ leagueId, run, busy }) {
  const [matches, setMatches] = useState([])
  const [draft,   setDraft]   = useState({})
  const reload = useCallback(() => {
    getLeagueMatches(leagueId).then(setMatches).catch(() => {})
  }, [leagueId])
  useEffect(reload, [reload])

  const played = matches.filter(m => new Date(m.kickoff) < Date.now())
    .sort((a, b) => new Date(b.kickoff) - new Date(a.kickoff))

  return (
    <Card>
      <H>Correct a result</H>
      <p style={{ fontSize: 11, color: 'var(--text-muted)', margin: '0 0 12px' }}>
        A correction propagates on the next rescore — there is no gate to fight.
        Clearing both boxes puts the match back to unplayed.
      </p>
      <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
        <button className="btn btn-primary" disabled={busy} style={{ fontSize: 12 }}
          onClick={() => run(() => rescore(leagueId), n => `Rescored — ${n} predictions changed`)}>
          Rescore this league
        </button>
        <button className="nav-btn" disabled={busy}
          onClick={() => run(() => publishPicks(), n => `${n} pick sheet${n === 1 ? '' : 's'} posted`)}>
          Publish locked pick sheets
        </button>
      </div>

      {played.slice(0, 40).map(m => {
        const d = draft[m.id] ?? { h: m.home_score ?? '', a: m.away_score ?? '' }
        return (
          <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 0', borderTop: '1px solid var(--border)' }}>
            <span style={{ flex: 1, fontSize: 12 }}>
              <span style={{ color: 'var(--text-muted)', marginRight: 6 }}>GW{m.gameweek}</span>
              {m.home} v {m.away}
            </span>
            <input className="input" value={d.h} inputMode="numeric" style={SCORE_BOX}
              onChange={e => setDraft(s => ({ ...s, [m.id]: { ...d, h: e.target.value } }))} />
            <input className="input" value={d.a} inputMode="numeric" style={SCORE_BOX}
              onChange={e => setDraft(s => ({ ...s, [m.id]: { ...d, a: e.target.value } }))} />
            <button className="nav-btn" disabled={busy} style={{ fontSize: 11 }}
              onClick={() => run(async () => { await correctScore(m.id, d.h, d.a); reload() }, 'Result saved')}>
              save
            </button>
          </div>
        )
      })}
    </Card>
  )
}

const SCORE_BOX = { width: 44, textAlign: 'center', padding: '6px 0', fontFamily: 'var(--font-mono)' }

// ── League ───────────────────────────────────────────────────────────────────

function LeagueTab({ league, run, busy }) {
  const [fee, setFee] = useState('')
  useEffect(() => { setFee(String(league?.entry_fee ?? '')) }, [league?.id, league?.entry_fee])
  if (!league) return null

  return (
    <Card>
      <H>{league.name}</H>
      <Row label="Matchweeks" value={`${league.first_gw} – ${league.last_gw}`} />
      <Row label="Window" value={
        league.starts_at
          ? `${new Date(league.starts_at).toLocaleDateString('en-GB')} → ${new Date(league.ends_at).toLocaleDateString('en-GB')}`
          : 'set by the fixture sync'} />
      <Row label="Status" value={league.status} />

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 14 }}>
        <span style={{ fontSize: 13, flex: 1 }}>Entry fee (₹)</span>
        <input className="input" value={fee} inputMode="numeric" style={{ width: 90, textAlign: 'right' }}
          onChange={e => setFee(e.target.value)} />
        <button className="nav-btn" disabled={busy} style={{ fontSize: 11 }}
          onClick={() => run(() => setEntryFee(league.id, fee), 'Entry fee saved')}>save</button>
      </div>

      <div style={{ display: 'flex', gap: 6, marginTop: 14, flexWrap: 'wrap' }}>
        {['upcoming', 'open', 'active', 'complete'].map(s => (
          <button key={s} className="nav-btn" disabled={busy || league.status === s} style={{ fontSize: 11 }}
            onClick={() => run(() => setLeagueStatus(league.id, s), `Status set to ${s}`)}>
            {s}
          </button>
        ))}
      </div>
      <p style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 10, marginBottom: 0 }}>
        The sync moves a league to <b>active</b> once its first match kicks off, and to
        <b> complete</b> when every fixture has finished. Set it by hand only to override that.
      </p>
    </Card>
  )
}

// ── Payouts ──────────────────────────────────────────────────────────────────

function PayoutsTab({ leagueId }) {
  const [rows, setRows] = useState([])
  const [err,  setErr]  = useState('')
  useEffect(() => { getPayouts(leagueId).then(setRows).catch(e => setErr(e.message)) }, [leagueId])

  return (
    <Card>
      <H>Payouts</H>
      <p style={{ fontSize: 11, color: 'var(--text-muted)', margin: '0 0 12px' }}>
        Paid entries only. Tied places pool the prizes they occupy and split them
        equally. Amounts floor to whole rupees; whatever rounding leaves behind shows
        on the last row rather than quietly disappearing.
      </p>
      {err && <p style={{ fontSize: 12, color: 'var(--red)' }}>{err}</p>}
      {rows.map((r, i) => (
        <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '7px 0', borderTop: '1px solid var(--border)' }}>
          <span style={{ fontSize: 13, color: r.username?.startsWith('(') ? 'var(--text-muted)' : 'var(--text)' }}>
            {r.rank != null && <span style={{ color: 'var(--text-muted)', marginRight: 8, fontFamily: 'var(--font-mono)' }}>{r.rank}</span>}
            {r.username}
          </span>
          <span style={{ display: 'flex', gap: 12, alignItems: 'baseline' }}>
            {r.points != null && <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{r.points} pts</span>}
            {r.share_pc != null && <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{Number(r.share_pc)}%</span>}
            <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--gold)', fontSize: 15 }}>
              ₹{Number(r.payout).toLocaleString('en-IN')}
            </span>
          </span>
        </div>
      ))}
    </Card>
  )
}

// ── bits ─────────────────────────────────────────────────────────────────────

function Shell({ children, nav }) {
  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingBottom: 48 }}>
      <div style={{ width: '100%', maxWidth: 620, margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24 }}>
          <BaawaHeader page="admin" />
          <button className="nav-btn" onClick={() => nav('/dashboard')}>← Dashboard</button>
        </div>
        {children}
      </div>
    </div>
  )
}
function Card({ children }) {
  return <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: '16px 18px', marginBottom: 12 }}>{children}</div>
}
function H({ children }) {
  return <h2 style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--accent)', margin: '0 0 10px' }}>{children}</h2>
}
function Row({ label, value }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '5px 0' }}>
      <span style={{ color: 'var(--text-muted)' }}>{label}</span><span>{value}</span>
    </div>
  )
}
function Banner({ tone, children }) {
  return (
    <p style={{
      fontSize: 12, marginBottom: 12, padding: '8px 12px', borderRadius: 8,
      background: tone === 'ok' ? 'rgba(34,197,94,0.1)' : 'rgba(244,63,94,0.1)',
      color: tone === 'ok' ? 'var(--pine)' : 'var(--red)',
    }}>{children}</p>
  )
}
