import { useState, useEffect, useMemo } from 'react'
import TeamCrest from './TeamCrest'
import { getPickLeagues, getPlayerPicks } from '../services/predictions'
import { leagueTitle } from '../utils/league'

/**
 * Every pick a player has already had scored, by league and gameweek.
 *
 * League across the top, gameweeks collapsed underneath — the shape the leagues
 * actually have. A flat list would be 380 rows by May, and the question anyone
 * is asking here ("what did they do in GW12?") is a gameweek question.
 *
 * Only the most recent gameweek opens by default. That is the one being argued
 * about; the rest are there when someone goes looking.
 *
 * There is no filtering in this component. Unplayed picks never arrive, because
 * player_picks in the database will not serve them — a guard written here would
 * be one refactor away from leaking a rival's picks before kickoff.
 */
export default function PastPicks({ playerId, isMe, username }) {
  const [leagues, setLeagues] = useState([])
  const [leagueId, setLeagueId] = useState(null)
  const [picks, setPicks] = useState([])
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let active = true
    setLoading(true)
    getPickLeagues(playerId)
      .then(ls => {
        if (!active) return
        setLeagues(ls)
        // Newest first: the league someone is playing right now is the one they
        // came to look at.
        setLeagueId(ls.length ? ls[ls.length - 1].league_id : null)
        if (!ls.length) setLoading(false)
      })
      .catch(e => { if (active) { setError(e.message); setLoading(false) } })
    return () => { active = false }
  }, [playerId])

  useEffect(() => {
    if (leagueId == null) return
    let active = true
    setLoading(true)
    getPlayerPicks(playerId, leagueId)
      .then(rows => {
        if (!active) return
        setPicks(rows)
        const last = rows.length ? rows[rows.length - 1].gameweek : null
        setOpen(last)
      })
      .catch(e => { if (active) setError(e.message) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [playerId, leagueId])

  const byGw = useMemo(() => {
    const g = new Map()
    for (const p of picks) {
      if (!g.has(p.gameweek)) g.set(p.gameweek, [])
      g.get(p.gameweek).push(p)
    }
    return [...g.entries()].sort((a, b) => b[0] - a[0])   // newest gameweek first
  }, [picks])

  const who = isMe ? 'You' : (username || 'They')

  return (
    <div style={{
      background: 'var(--card)', border: '1px solid var(--border)',
      borderRadius: 12, padding: '16px 18px', marginBottom: 12,
    }}>
      <h2 style={{
        fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.08em',
        color: 'var(--accent)', margin: '0 0 12px',
      }}>Past predictions</h2>

      {error ? (
        <p style={{ fontSize: 13, color: 'var(--red)', margin: 0 }}>{error}</p>
      ) : !leagues.length && !loading ? (
        <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: 0 }}>
          {isMe
            ? 'Nothing yet. Your picks appear here once their matches kick off.'
            : 'No played picks yet.'}
        </p>
      ) : (
        <>
          {leagues.length > 1 && (
            <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 10, marginBottom: 4 }}>
              {leagues.map(l => (
                <button key={l.league_id} className="nav-btn"
                  onClick={() => setLeagueId(l.league_id)}
                  style={{
                    fontSize: 11, whiteSpace: 'nowrap', padding: '6px 12px', borderRadius: 16,
                    border: `1px solid ${l.league_id === leagueId ? 'var(--accent)' : 'var(--border)'}`,
                    color: l.league_id === leagueId ? 'var(--accent)' : 'var(--text-muted)',
                  }}>
                  {leagueTitle(l.league_sequence, l.league_name)} · {l.points}
                </button>
              ))}
            </div>
          )}

          {loading ? (
            <div style={{ display: 'flex', justifyContent: 'center', padding: 20 }}>
              <span className="spinner" />
            </div>
          ) : !byGw.length ? (
            <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: 0 }}>
              No played picks in this league yet.
            </p>
          ) : byGw.map(([gw, rows]) => {
            const pts  = rows.reduce((s, r) => s + (r.points ?? 0), 0)
            const isOpen = open === gw
            return (
              <div key={gw} style={{ borderTop: '1px solid var(--border)' }}>
                <button
                  onClick={() => setOpen(isOpen ? null : gw)}
                  style={{
                    width: '100%', display: 'flex', alignItems: 'center', gap: 10,
                    background: 'none', border: 'none', padding: '11px 0',
                    cursor: 'pointer', color: 'inherit', textAlign: 'left',
                  }}>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)', width: 12 }}>
                    {isOpen ? '▾' : '▸'}
                  </span>
                  <span style={{ flex: 1, fontSize: 13.5 }}>Gameweek {gw}</span>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    {rows.length} pick{rows.length === 1 ? '' : 's'}
                  </span>
                  <span style={{
                    fontFamily: 'var(--font-mono)', fontSize: 15,
                    color: pts > 0 ? 'var(--gold)' : 'var(--text-muted)', minWidth: 30, textAlign: 'right',
                  }}>{pts}</span>
                </button>

                {isOpen && (
                  <div style={{ paddingBottom: 8 }}>
                    {rows.map(r => <PickRow key={r.match_id} r={r} who={who} />)}
                  </div>
                )}
              </div>
            )
          })}
        </>
      )}
    </div>
  )
}

const CHIP = { joker: '⚡', wildcard: '🛡' }

function PickRow({ r, who }) {
  const played = r.home_score != null && r.away_score != null
  const hit    = played && r.pick_home === r.home_score && r.pick_away === r.away_score

  return (
    <div style={{
      padding: '9px 0 9px 22px', borderTop: '1px solid var(--border)',
      display: 'flex', flexDirection: 'column', gap: 5,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <TeamCrest src={r.home_logo} alt={r.home} size={18} />
        <span style={{ flex: 1, fontSize: 12.5, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {r.home}
        </span>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: played ? 'var(--text)' : 'var(--text-muted)' }}>
          {played ? `${r.home_score}–${r.away_score}` : '· ·'}
        </span>
        <span style={{ flex: 1, fontSize: 12.5, textAlign: 'right', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {r.away}
        </span>
        <TeamCrest src={r.away_logo} alt={r.away} size={18} />
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11 }}>
        <span style={{ color: 'var(--text-muted)' }}>
          {who} said <span style={{
            fontFamily: 'var(--font-mono)',
            color: hit ? 'var(--gold)' : 'var(--bone)',
          }}>{r.pick_home}–{r.pick_away}</span>
        </span>
        {r.chip && <span title={r.chip}>{CHIP[r.chip] ?? ''}</span>}
        <span style={{ flex: 1 }} />
        {/* A match that has locked but not finished has no points yet. Showing
            "+0" there would read as a duck rather than as "not played". */}
        {played ? (
          <span style={{
            fontFamily: 'var(--font-mono)', padding: '2px 8px', borderRadius: 20,
            background: r.points > 0 ? 'var(--clay-bg)' : 'transparent',
            color: r.points > 0 ? 'var(--accent)' : 'var(--text-muted)',
          }}>{r.points ?? 0}</span>
        ) : (
          <span style={{ color: 'var(--text-muted)' }}>
            {r.status === 'live' ? 'in play' : 'locked'}
          </span>
        )}
      </div>
    </div>
  )
}
