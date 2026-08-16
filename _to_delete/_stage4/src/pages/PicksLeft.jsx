import { useState, useEffect } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import BaawaHeader from '../components/BaawaHeader'
import MountainRidge from '../components/MountainRidge'
import {
  getCurrentLeague, getLeagueMatches, getMyPredictions, getMyChips,
  isMatchLocked, formatCountdown, msUntilLock,
} from '../services/predictions'

/** What you still owe, most urgent first. Locked matches are gone — nothing you
 *  can do about those, and listing them is just noise. */
export default function PicksLeft() {
  const nav = useNavigate()
  const { user } = useAuth()
  const [rows, setRows] = useState([])
  const [chips, setChips] = useState({})
  const [loading, setLoading] = useState(true)
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    let active = true
    ;(async () => {
      if (!user?.id) return
      try {
        const lg = await getCurrentLeague()
        if (!lg || !active) { setLoading(false); return }
        const ms = await getLeagueMatches(lg.id)
        const [preds, ch] = await Promise.all([
          getMyPredictions(ms.map(m => m.id), user.id),
          getMyChips(lg.id, user.id),
        ])
        if (!active) return
        setChips(ch)
        setRows(ms.filter(m => !isMatchLocked(m, Date.now()) && !preds[m.id])
                  .sort((a, b) => new Date(a.kickoff) - new Date(b.kickoff)))
      } catch (e) { console.warn('[picksleft]', e.message) }
      finally { if (active) setLoading(false) }
    })()
    return () => { active = false }
  }, [user?.id])

  if (loading) return (
    <div className="page fade-in" style={{ alignItems: 'center', justifyContent: 'center' }}>
      <span className="spinner" />
    </div>
  )

  const gwsMissingChips = [...new Set(rows.map(r => r.gameweek))]
    .filter(gw => !chips[gw]?.joker || !chips[gw]?.wildcard)

  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingBottom: 88 }}>
      <div style={{ width: '100%', maxWidth: 540, margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24 }}>
          <BaawaHeader page="picks left" />
          <button className="nav-btn" onClick={() => nav('/dashboard')}>← Dashboard</button>
        </div>

        {rows.length === 0 ? (
          <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: '48px 24px', textAlign: 'center' }}>
            <div style={{ fontSize: 32, marginBottom: 12 }}>✅</div>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>All caught up</div>
            <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 22 }}>
              Every open match has a pick on it.
            </div>
            <MountainRidge />
            <div style={{ fontFamily: "'Instrument Serif', serif", fontStyle: 'italic', fontSize: 15, color: 'var(--accent)', marginTop: 12 }}>
              See you at the summit.
            </div>
          </div>
        ) : (
          <>
            <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14 }}>
              {rows.length} match{rows.length === 1 ? '' : 'es'} without a pick. Soonest first.
            </p>
            {rows.map(m => {
              const left = msUntilLock(m, now)
              const urgent = left < 3600_000 * 6
              return (
                <Link key={m.id} to="/predictions" style={{
                  display: 'flex', alignItems: 'center', gap: 10, textDecoration: 'none', color: 'inherit',
                  background: 'var(--card)', border: `1px solid ${urgent ? 'rgba(244,63,94,0.35)' : 'var(--border)'}`,
                  borderRadius: 10, padding: '11px 14px', marginBottom: 8,
                }}>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)', width: 40 }}>GW{m.gameweek}</span>
                  <span style={{ flex: 1, fontSize: 13 }}>{m.home} v {m.away}</span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: urgent ? 'var(--red)' : 'var(--text-muted)' }}>
                    {formatCountdown(left)}
                  </span>
                </Link>
              )
            })}
          </>
        )}

        {gwsMissingChips.length > 0 && (
          <div style={{ background: 'var(--ember-bg)', border: '1px solid rgba(251,146,60,0.2)', borderRadius: 10, padding: '12px 16px', marginTop: 14 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--gold)', marginBottom: 4 }}>Chips unplayed</div>
            {gwsMissingChips.map(gw => (
              <div key={gw} style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                GW{gw} — {!chips[gw]?.joker && '⚡ joker'}
                {!chips[gw]?.joker && !chips[gw]?.wildcard && ' and '}
                {!chips[gw]?.wildcard && '🛡 wildcard'} still available
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
