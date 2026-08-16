import { useEffect, useState } from 'react'
import { getMatchStats } from '../services/stats'

/**
 * Bottom sheet with post-match stats. Backdrop click closes, Escape closes,
 * drag-handle pill is decorative — same as the World Cup panel.
 */
export default function MatchStatsPanel({ match, onClose }) {
  const [stats, setStats]   = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    getMatchStats(match).then(s => { if (active) { setStats(s); setLoading(false) } })
    return () => { active = false }
  }, [match])

  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      onClick={e => { if (e.target === e.currentTarget) onClose() }}
      style={{
        position: 'fixed', inset: 0, zIndex: 950,
        background: 'rgba(5,8,12,.65)', backdropFilter: 'blur(3px)',
        display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
      }}>
      <div style={{
        width: '100%', maxWidth: 520, maxHeight: '82vh', overflowY: 'auto',
        background: 'var(--card)', borderTopLeftRadius: 20, borderTopRightRadius: 20,
        border: '1px solid var(--border)', borderBottom: 'none',
        padding: '10px 20px calc(24px + env(safe-area-inset-bottom))',
        animation: 'slideUp .24s ease-out',
      }}>
        <div style={{ width: 40, height: 4, borderRadius: 2, background: 'var(--border)', margin: '4px auto 16px' }} />

        <div style={{ textAlign: 'center', marginBottom: 18 }}>
          <div style={{ fontSize: 15, fontWeight: 600 }}>{match.home} vs {match.away}</div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 30, color: 'var(--accent)', marginTop: 4 }}>
            {match.home_score}–{match.away_score}
          </div>
        </div>

        {loading ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 32 }}><span className="spinner" /></div>
        ) : !stats ? (
          <p style={{ fontSize: 13, color: 'var(--text-muted)', textAlign: 'center', padding: '20px 0' }}>
            No stats available for this match yet.
          </p>
        ) : (
          <>
            <Bar label="Possession" home={stats.possession.home} away={stats.possession.away} />
            <Bar label="Shots"      home={stats.shots.home}      away={stats.shots.away} />
            <Bar label="On target"  home={stats.onTarget.home}   away={stats.onTarget.away} />

            {stats.scorers.length > 0 && (
              <Section title="Goals">
                {stats.scorers.map((s, i) => (
                  <Line key={i} left={`⚽ ${s.player}`} right={s.clock} sub={s.team} />
                ))}
              </Section>
            )}

            {stats.cards.length > 0 && (
              <Section title="Cards">
                {stats.cards.map((c, i) => (
                  <Line key={i} left={`${c.type === 'red' ? '🟥' : '🟨'} ${c.player ?? '—'}`}
                        right={c.clock} sub={c.team} />
                ))}
              </Section>
            )}
          </>
        )}

        <button className="nav-btn" onClick={onClose}
          style={{ display: 'block', margin: '20px auto 0', fontSize: 13 }}>Close</button>
      </div>

      <style>{`@keyframes slideUp { from { transform: translateY(100%) } to { transform: none } }`}</style>
    </div>
  )
}

function Bar({ label, home, away }) {
  const num = v => parseFloat(String(v ?? '').replace('%', '')) || 0
  const h = num(home), a = num(away), total = h + a
  const pct = total ? (h / total) * 100 : 50
  if (home == null && away == null) return null
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 5 }}>
        <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--accent)' }}>{home ?? '–'}</span>
        <span style={{ color: 'var(--text-muted)' }}>{label}</span>
        <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--gold)' }}>{away ?? '–'}</span>
      </div>
      <div style={{ display: 'flex', height: 5, borderRadius: 3, overflow: 'hidden', background: 'var(--border)' }}>
        <div style={{ width: `${pct}%`, background: 'var(--accent)' }} />
        <div style={{ width: `${100 - pct}%`, background: 'var(--gold)' }} />
      </div>
    </div>
  )
}

function Section({ title, children }) {
  return (
    <div style={{ marginTop: 18 }}>
      <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.08em', color: 'var(--accent)', marginBottom: 8 }}>
        {title}
      </div>
      {children}
    </div>
  )
}

function Line({ left, right, sub }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '5px 0', fontSize: 13 }}>
      <span>{left} {sub && <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>· {sub}</span>}</span>
      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text-muted)' }}>{right}</span>
    </div>
  )
}
