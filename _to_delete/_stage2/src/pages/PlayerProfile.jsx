import { useState, useEffect } from 'react'
import { useParams, useNavigate, Link } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import BaawaHeader from '../components/BaawaHeader'
import { supabase } from '../lib/supabase'
import { getPlayerHistory } from '../services/predictions'

/**
 * A player's page: who they are, and every league they have finished.
 *
 * This is the "long arc" the handoff doc wanted instead of a live cross-league
 * season table. A newcomer joining at the third break is not staring at a
 * standings table they can never win; the history lives on the profile, where
 * it is a record rather than a barrier.
 */
export default function PlayerProfile() {
  const { playerId } = useParams()
  const nav = useNavigate()
  const { user } = useAuth()

  const [player,  setPlayer]  = useState(null)
  const [history, setHistory] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const { data } = await supabase
          .from('player_profiles')
          .select('id, username, full_name, tagline, created_at')
          .eq('id', playerId).maybeSingle()
        const h = await getPlayerHistory(playerId)
        if (!active) return
        setPlayer(data); setHistory(h)
      } catch (e) {
        console.warn('[profile]', e.message)
      } finally { if (active) setLoading(false) }
    })()
    return () => { active = false }
  }, [playerId])

  if (loading) return (
    <div className="page fade-in" style={{ alignItems: 'center', justifyContent: 'center' }}>
      <span className="spinner" />
    </div>
  )

  const isMe    = playerId === user?.id
  const wins    = history.filter(h => h.rank === 1).length
  const podiums = history.filter(h => h.rank <= 3).length
  const best    = history.length ? Math.min(...history.map(h => h.rank)) : null
  const total   = history.reduce((s, h) => s + h.points, 0)

  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingBottom: 48 }}>
      <div style={{ width: '100%', maxWidth: 560, margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24 }}>
          <BaawaHeader page="profile" />
          <button className="nav-btn" onClick={() => nav(-1)}>← Back</button>
        </div>

        <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: '18px 20px', marginBottom: 12 }}>
          <div style={{ fontSize: 22, fontWeight: 600 }}>
            {player?.username ?? 'Unknown player'}
            {isMe && <span style={{ fontSize: 11, color: 'var(--accent)', marginLeft: 8 }}>you</span>}
          </div>
          {player?.full_name && (
            <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 2 }}>{player.full_name}</div>
          )}
          {player?.tagline && (
            <div style={{ fontFamily: "'Instrument Serif', serif", fontStyle: 'italic', fontSize: 15, color: 'var(--bone)', marginTop: 8 }}>
              “{player.tagline}”
            </div>
          )}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: 12 }}>
          <Stat label="Leagues" value={history.length} />
          <Stat label="Wins" value={wins} accent="var(--gold)" />
          <Stat label="Podiums" value={podiums} />
          <Stat label="Best" value={best ? `#${best}` : '–'} />
        </div>

        <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: '16px 18px' }}>
          <h2 style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--accent)', margin: '0 0 12px' }}>
            Past leagues
          </h2>
          {history.length === 0 ? (
            <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: 0 }}>
              No completed leagues yet. Results appear here once a league finishes.
            </p>
          ) : (
            <>
              {history.map(h => (
                <Link key={h.league_id} to={`/history/${h.league_id}/${player?.username ?? ''}`}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0',
                    borderTop: '1px solid var(--border)', textDecoration: 'none', color: 'inherit',
                  }}>
                  <span style={{ fontSize: h.rank <= 3 ? 20 : 14, fontFamily: h.rank <= 3 ? 'inherit' : 'var(--font-mono)', color: h.rank <= 3 ? 'var(--gold)' : 'var(--text-muted)', width: 32 }}>
                    {{ 1: '🥇', 2: '🥈', 3: '🥉' }[h.rank] ?? h.rank}
                  </span>
                  <span style={{ flex: 1, fontSize: 14 }}>{h.league_name}</span>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    {h.exact_scores}🎯 {h.correct_outcomes}✓
                  </span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 18, color: 'var(--text)' }}>{h.points}</span>
                </Link>
              ))}
              <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 12, marginTop: 4, borderTop: '1px solid var(--border)', fontSize: 13 }}>
                <span style={{ color: 'var(--text-muted)' }}>Career points</span>
                <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--gold)', fontSize: 18 }}>{total}</span>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function Stat({ label, value, accent }) {
  return (
    <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: '12px 8px', textAlign: 'center' }}>
      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 20, color: accent ?? 'var(--text)' }}>{value}</div>
      <div style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-muted)', marginTop: 4 }}>{label}</div>
    </div>
  )
}
