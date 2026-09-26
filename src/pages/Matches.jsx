import { useState, useEffect, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import BaawaHeader from '../components/BaawaHeader'
import TeamCrest from '../components/TeamCrest'
import OddsBar from '../components/OddsBar'
import FormDots from '../components/FormDots'
import { formatKickoffIST } from '../utils/time'
import { getLeagues, getLeagueMatches, getClubForm, isFinished } from '../services/predictions'
import { leagueTitle } from '../utils/league'

/** Read-only fixture list, by league and gameweek. No picks, no inputs. */
export default function Matches() {
  const nav = useNavigate()
  const [leagues, setLeagues]   = useState([])
  const [leagueId, setLeagueId] = useState(null)
  const [matches, setMatches]   = useState([])
  const [loading, setLoading]   = useState(true)

  useEffect(() => {
    getLeagues().then(ls => {
      setLeagues(ls)
      setLeagueId(prev => prev ?? ls.find(l => l.status === 'active')?.id ?? ls[0]?.id ?? null)
    }).catch(() => setLoading(false))
  }, [])

  useEffect(() => {
    if (!leagueId) return
    setLoading(true)
    getLeagueMatches(leagueId).then(setMatches).catch(() => {}).finally(() => setLoading(false))
  }, [leagueId])

  const byGw = useMemo(() => {
    const g = {}
    for (const m of matches) (g[m.gameweek] ??= []).push(m)
    return g
  }, [matches])

  const [form, setForm] = useState({})
  useEffect(() => {
    let active = true
    getClubForm().then(f => { if (active) setForm(f) })
      .catch(err => console.warn('[fixtures] form unavailable:', err.message))
    return () => { active = false }
  }, [])

  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingBottom: 88 }}>
      <div style={{ width: '100%', maxWidth: 560, margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 20 }}>
          <BaawaHeader page="fixtures" />
          <button className="nav-btn" onClick={() => nav('/dashboard')}>← Dashboard</button>
        </div>

        <select className="input" value={leagueId ?? ''} style={{ width: '100%', marginBottom: 18 }}
          onChange={e => setLeagueId(Number(e.target.value))}>
          {leagues.map(l => (
            <option key={l.id} value={l.id}>{leagueTitle(l.sequence, l.name)} · GW{l.first_gw}–{l.last_gw}</option>
          ))}
        </select>

        {loading ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><span className="spinner" /></div>
        ) : Object.keys(byGw).map(Number).sort((a, b) => a - b).map(gw => (
          <div key={gw} style={{ marginBottom: 20 }}>
            <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--accent)', marginBottom: 8 }}>
              Gameweek {gw}
            </div>
            {byGw[gw].map(m => (
              <div key={m.id} style={{
                background: 'var(--card)', border: '1px solid var(--border)',
                borderRadius: 10, padding: '10px 14px', marginBottom: 6,
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <TeamCrest src={m.home_logo} alt={m.home} size={22} />
                  <span style={{ flex: 1, fontSize: 13, minWidth: 0 }}>
                    <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.home}</span>
                    {form[m.home] && <FormDots form={form[m.home]} size={11} />}
                  </span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: isFinished(m) ? 'var(--text)' : 'var(--text-muted)', minWidth: 54, textAlign: 'center' }}>
                    {isFinished(m) ? `${m.home_score}–${m.away_score}` : formatKickoffIST(m.kickoff).split(' · ').slice(-1)[0]}
                  </span>
                  <span style={{ flex: 1, fontSize: 13, textAlign: 'right', minWidth: 0 }}>
                    <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.away}</span>
                    {form[m.away] && <FormDots form={form[m.away]} size={11} />}
                  </span>
                  <TeamCrest src={m.away_logo} alt={m.away} size={22} />
                </div>
                {/* Bar only on this page: the fixture list is long, and three
                    percentages per row would drown the fixtures themselves. */}
                {!isFinished(m) && <OddsBar match={m} compact />}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
