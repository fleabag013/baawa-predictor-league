import { useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import BaawaHeader from '../components/BaawaHeader'
import { getPlayerBreakdown, getLeagues } from '../services/predictions'
import { leagueTitle } from '../utils/league'

/**
 * Gameweek-by-gameweek breakdown of how someone scored in one league.
 *
 * Reads `match_picks`, which is guarded by `lock_at <= now()` — so even looking
 * at your own page you cannot see an unlocked pick here, and looking at someone
 * else's can never reveal one early.
 */
export default function PointsHistory() {
  const { leagueId, username } = useParams()
  const nav = useNavigate()
  const [byGw,   setByGw]   = useState({})
  const [league, setLeague] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const [rows, leagues] = await Promise.all([
          getPlayerBreakdown(Number(leagueId), username),
          getLeagues(),
        ])
        if (!active) return
        setByGw(rows)
        setLeague(leagues.find(l => l.id === Number(leagueId)) ?? null)
      } catch (e) { console.warn('[history]', e.message) }
      finally { if (active) setLoading(false) }
    })()
    return () => { active = false }
  }, [leagueId, username])

  if (loading) return (
    <div className="page fade-in" style={{ alignItems: 'center', justifyContent: 'center' }}>
      <span className="spinner" />
    </div>
  )

  const gws = Object.keys(byGw).map(Number).sort((a, b) => a - b)
  const total = gws.reduce((s, gw) => s + byGw[gw].reduce((t, r) => t + (r.points ?? 0), 0), 0)

  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingBottom: 88 }}>
      <div style={{ width: '100%', maxWidth: 560, margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24 }}>
          <div>
            <BaawaHeader page="points" />
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
              {username} · {leagueTitle(league?.sequence, league?.name)}
            </div>
          </div>
          <button className="nav-btn" onClick={() => nav(-1)}>← Back</button>
        </div>

        {gws.length === 0 ? (
          <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: '48px 24px', textAlign: 'center' }}>
            <div style={{ fontSize: 32, marginBottom: 12 }}>📭</div>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Nothing to show yet</div>
            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              Picks appear here once their match locks.
            </div>
          </div>
        ) : gws.map(gw => {
          const rows = byGw[gw]
          const gwPts = rows.reduce((t, r) => t + (r.points ?? 0), 0)
          return (
            <div key={gw} style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: '14px 16px', marginBottom: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
                <span style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--accent)' }}>
                  Gameweek {gw}
                </span>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 18, color: gwPts > 0 ? 'var(--gold)' : 'var(--text-muted)' }}>
                  {gwPts} pts
                </span>
              </div>
              {rows.map(r => (
                <div key={r.match_id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', borderTop: '1px solid var(--border)', fontSize: 12 }}>
                  <span style={{ flex: 1, color: 'var(--text)' }}>{r.home} v {r.away}</span>
                  <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
                    {r.home_score}–{r.away_score}
                  </span>
                  {r.chip === 'joker'    && <span title="Joker">⚡</span>}
                  {r.chip === 'wildcard' && <span title="Wildcard">🛡</span>}
                  <span style={{
                    fontFamily: 'var(--font-mono)', width: 34, textAlign: 'right',
                    color: r.points > 0 ? 'var(--accent)' : 'var(--text-muted)',
                  }}>{r.points ?? 0}</span>
                </div>
              ))}
            </div>
          )
        })}

        {gws.length > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '14px 18px', background: 'var(--clay-bg)', border: '1px solid rgba(56,189,248,0.2)', borderRadius: 12 }}>
            <span style={{ fontSize: 13 }}>Total</span>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 22, color: 'var(--gold)' }}>{total}</span>
          </div>
        )}
      </div>
    </div>
  )
}
