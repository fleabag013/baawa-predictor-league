import { useState, useEffect } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import BaawaHeader from '../components/BaawaHeader'
import TeamCrest from '../components/TeamCrest'
import FormDots from '../components/FormDots'
import GuestBanner from '../components/GuestBanner'
import { getLeagueTable, getClubForm } from '../services/predictions'

/**
 * The actual Premier League table.
 *
 * Nothing here affects the predictor league — it is the thing everyone has open
 * in another tab anyway. Your own club is highlighted, which is the only reason
 * this page is more interesting than the BBC's version of it.
 */
export default function LeagueTable() {
  const nav = useNavigate()
  const { profile, user } = useAuth()
  const [rows, setRows] = useState([])
  const [form, setForm] = useState({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  useEffect(() => {
    let active = true
    Promise.all([getLeagueTable(), getClubForm().catch(() => ({}))])
      .then(([t, f]) => { if (active) { setRows(t); setForm(f) } })
      .catch(e => { if (active) setError(e.message) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  const updated = rows[0]?.updated_at

  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingBottom: 88 }}>
      <div style={{ width: '100%', maxWidth: 560, margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 20 }}>
          <BaawaHeader page="table" />
          {user
            ? <button className="nav-btn" onClick={() => nav('/dashboard')}>← Dashboard</button>
            : <Link className="nav-btn" to="/leaderboard">← League</Link>}
        </div>

        {!user && <GuestBanner />}

        {loading ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><span className="spinner" /></div>
        ) : error ? (
          <p style={{ fontSize: 13, color: 'var(--red)' }}>{error}</p>
        ) : !rows.length ? (
          <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
            The table appears once the season is under way and the first sync has run.
          </p>
        ) : (
          <>
            <div style={{
              background: 'var(--card)', border: '1px solid var(--border)',
              borderRadius: 12, padding: '6px 12px 10px',
            }}>
              <div style={{
                display: 'grid', gridTemplateColumns: '22px 22px 1fr 26px 30px 30px',
                gap: 8, alignItems: 'center', padding: '10px 0 8px',
                fontSize: 9.5, textTransform: 'uppercase', letterSpacing: '.06em',
                color: 'var(--text-muted)', borderBottom: '1px solid var(--border)',
              }}>
                <span>#</span><span /><span>Club</span>
                <span style={{ textAlign: 'right' }}>Pl</span>
                <span style={{ textAlign: 'right' }}>GD</span>
                <span style={{ textAlign: 'right' }}>Pts</span>
              </div>

              {rows.map(r => {
                const mine = profile?.club && r.club === profile.club
                return (
                  <div key={r.club}>
                    <div style={{
                      display: 'grid', gridTemplateColumns: '22px 22px 1fr 26px 30px 30px',
                      gap: 8, alignItems: 'center', padding: '9px 0 4px',
                      borderTop: '1px solid var(--border)',
                      background: mine ? 'var(--clay-bg)' : 'transparent',
                    }}>
                      <span style={{
                        fontFamily: 'var(--font-mono)', fontSize: 12,
                        color: bandColour(r.position, rows.length),
                      }}>{r.position}</span>
                      <TeamCrest src={r.crest} alt={r.club} size={20} />
                      <span style={{
                        fontSize: 13, minWidth: 0, overflow: 'hidden',
                        textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        color: mine ? 'var(--accent)' : 'var(--text)',
                        fontWeight: mine ? 600 : 400,
                      }}>{r.club}</span>
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, textAlign: 'right', color: 'var(--text-muted)' }}>{r.played}</span>
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, textAlign: 'right', color: 'var(--text-muted)' }}>
                        {r.goal_difference > 0 ? `+${r.goal_difference}` : r.goal_difference}
                      </span>
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 14, textAlign: 'right', color: 'var(--text)' }}>{r.points}</span>
                    </div>
                    {form[r.club] && (
                      <div style={{ paddingLeft: 52, paddingBottom: 7 }}>
                        <FormDots form={form[r.club]} size={13} />
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 10, color: 'var(--text-muted)', marginTop: 12 }}>
              <span><Swatch c="var(--accent)" /> Champions League</span>
              <span><Swatch c="var(--red)" /> Relegation</span>
              <span style={{ marginLeft: 'auto' }}>
                Form: newest first{updated ? ` · table updated ${new Date(updated).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })} IST` : ''}
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

/**
 * Top four and the bottom three. Hardcoding 4 is fine — what is not fine is
 * hardcoding 17 for the relegation line, because the table is short in August
 * before every club has a row, and a fixed number would paint mid-table clubs
 * red. It is counted from the bottom of whatever we actually have.
 */
function bandColour(position, total) {
  if (position <= 4) return 'var(--accent)'
  if (total >= 20 && position > total - 3) return 'var(--red)'
  return 'var(--text-muted)'
}

function Swatch({ c }) {
  return <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: c, marginRight: 4 }} />
}
