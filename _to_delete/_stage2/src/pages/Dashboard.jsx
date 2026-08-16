import { useState, useEffect } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import BaawaHeader from '../components/BaawaHeader'
import { signOut } from '../services/auth'
import {
  getCurrentLeague, getLeagueMatches, getMyPredictions, getMyChips,
  getStandings, getMyEntries, joinLeague, isMatchLocked,
} from '../services/predictions'

export default function Dashboard() {
  const nav = useNavigate()
  const { user, profile, profileError } = useAuth()

  const [league, setLeague]   = useState(null)
  const [stats,  setStats]    = useState(null)
  const [joined, setJoined]   = useState(false)
  const [loading, setLoading] = useState(true)
  const [notice, setNotice]   = useState('')

  useEffect(() => {
    let active = true
    ;(async () => {
      if (!user?.id) return
      try {
        const lg = await getCurrentLeague()
        if (!lg || !active) { setLoading(false); return }
        const [matches, entries, standings] = await Promise.all([
          getLeagueMatches(lg.id), getMyEntries(), getStandings(lg.id),
        ])
        const [preds, chips] = await Promise.all([
          getMyPredictions(matches.map(m => m.id), user.id),
          getMyChips(lg.id, user.id),
        ])
        if (!active) return
        const now  = Date.now()
        const open = matches.filter(m => !isMatchLocked(m, now))
        const me   = standings.find(r => r.player_id === user.id)
        setLeague(lg)
        setJoined(entries.some(e => e.league_id === lg.id))
        setStats({
          points:    me?.points ?? 0,
          rank:      me?.rank ?? null,
          players:   standings.length,
          picksLeft: open.filter(m => !preds[m.id]).length,
          openCount: open.length,
          chips,
          nextGw:    open.length ? Math.min(...open.map(m => m.gameweek)) : null,
        })
      } catch (err) {
        console.warn('[dashboard]', err.message)
      } finally { if (active) setLoading(false) }
    })()
    return () => { active = false }
  }, [user?.id])

  async function handleJoin() {
    try { await joinLeague(league.id, user.id); setJoined(true) }
    catch (err) { setNotice(err.message) }
  }

  if (loading) return (
    <div className="page fade-in" style={{ alignItems: 'center', justifyContent: 'center' }}>
      <span className="spinner" />
    </div>
  )

  const gwChips = stats?.chips?.[stats?.nextGw] ?? {}

  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingBottom: 48 }}>
      <div style={{ width: '100%', maxWidth: 540, margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24 }}>
          <div>
            <BaawaHeader page="dashboard" />
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
              {profile?.username ?? '—'}{league ? ` · ${league.name}` : ''}
            </div>
          </div>
          <button className="nav-btn" onClick={async () => { await signOut(); nav('/login') }}>Sign out</button>
        </div>

        {profileError && (
          <p style={{ fontSize: 12, color: 'var(--red)', marginBottom: 12 }}>{profileError}</p>
        )}
        {notice && <p style={{ fontSize: 12, color: 'var(--red)', marginBottom: 12 }}>{notice}</p>}

        {!league ? (
          <Card><Empty glyph="⏳" title="No league yet"
            body="The first league opens once fixtures are synced." /></Card>
        ) : !joined ? (
          <Card>
            <Empty glyph="🎟" title={`Join ${league.name}`}
              body={`Entry ₹${league.entry_fee}. Entries close when the first match kicks off.`} />
            <button className="btn btn-primary" onClick={handleJoin} style={{ marginTop: 12 }}>Join this league</button>
          </Card>
        ) : (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: 12 }}>
              <Stat label="Points" value={stats.points} accent="var(--gold)" />
              <Stat label="Rank" value={stats.rank ? `#${stats.rank}` : '–'} />
              <Stat label="Players" value={stats.players} />
            </div>

            <Card>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>
                    {stats.picksLeft > 0
                      ? `${stats.picksLeft} pick${stats.picksLeft === 1 ? '' : 's'} left`
                      : 'All picks in'}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                    {stats.openCount} match{stats.openCount === 1 ? '' : 'es'} still open
                  </div>
                </div>
                <Link className="btn btn-primary" to="/predictions" style={{ width: 'auto', padding: '8px 16px' }}>
                  Make picks →
                </Link>
              </div>
              {stats.nextGw != null && (
                <div style={{ display: 'flex', gap: 8, marginTop: 12, fontSize: 11 }}>
                  <ChipState glyph="⚡" label="Joker"    placed={!!gwChips.joker} />
                  <ChipState glyph="🛡" label="Wildcard" placed={!!gwChips.wildcard} />
                  <span style={{ color: 'var(--text-muted)' }}>· GW {stats.nextGw}</span>
                </div>
              )}
            </Card>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginTop: 12 }}>
              <Link className="nav-btn" to="/leaderboard" style={NAV}>🏔 Leaderboard</Link>
              <Link className="nav-btn" to="/sidelines"   style={NAV}>💬 Sideline</Link>
              <Link className="nav-btn" to="/picks-left"  style={NAV}>📋 Picks left</Link>
              <Link className="nav-btn" to="/fixtures"    style={NAV}>📅 Fixtures</Link>
              <Link className="nav-btn" to={`/player/${user.id}`} style={NAV}>👤 Profile</Link>
              <Link className="nav-btn" to="/rules"       style={NAV}>📖 Rules</Link>
              {profile?.is_admin && (
                <Link className="nav-btn" to="/admin" style={{ ...NAV, color: 'var(--gold)' }}>🔧 Admin</Link>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

const NAV = { textAlign: 'center', padding: '10px 4px', fontSize: 12 }

function Card({ children }) {
  return <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: '16px 18px' }}>{children}</div>
}
function Stat({ label, value, accent }) {
  return (
    <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: '14px 12px', textAlign: 'center' }}>
      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 24, color: accent ?? 'var(--text)' }}>{value}</div>
      <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-muted)', marginTop: 4 }}>{label}</div>
    </div>
  )
}
function ChipState({ glyph, label, placed }) {
  return (
    <span style={{ color: placed ? 'var(--gold)' : 'var(--text-muted)' }}>
      {glyph} {label} {placed ? 'placed' : 'unused'}
    </span>
  )
}
function Empty({ glyph, title, body }) {
  return (
    <div style={{ textAlign: 'center', padding: '20px 0' }}>
      <div style={{ fontSize: 32, marginBottom: 8 }}>{glyph}</div>
      <div style={{ fontWeight: 600, marginBottom: 4 }}>{title}</div>
      <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>{body}</div>
    </div>
  )
}
