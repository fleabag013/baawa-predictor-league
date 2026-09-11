import { useState, useEffect } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import BaawaHeader from '../components/BaawaHeader'
import TeamCrest from '../components/TeamCrest'
import UpsetCard from '../components/UpsetCard'
import GuestBanner from '../components/GuestBanner'
import { getCurrentLeague, getStandings, getMyEntries, getPrizeSplit, getLeaguePot, getUpsets } from '../services/predictions'

/**
 * Per-league standings.
 *
 * The World Cup version recomputed the whole leaderboard in the browser and then
 * wrote the result back to `cache/leaderboard` from the client — so the standings
 * everyone saw were only as fresh, and as correct, as whoever last opened the
 * page. This reads a server-side `standings` view. Nothing is computed here and
 * nothing is written back.
 *
 * Prize percentages are of the TOTAL pot and are read from prize_split,
 * one denominator. The old page showed a "distributable" figure of
 * `players × 500 × 0.9` and then percentages of *that*, which is the
 * two-denominator confusion the rebuild set out to remove.
 */

function agoLabel(ts) {
  const mins = Math.floor((Date.now() - ts) / 60000)
  if (mins < 1)  return 'just now'
  if (mins === 1) return '1 min ago'
  if (mins < 60) return `${mins} mins ago`
  const h = Math.floor(mins / 60)
  return h === 1 ? '1 hour ago' : `${h} hours ago`
}

// Colours only. The percentages come from prize_split — they used to live here
// as constants, and the rupee figures below were computed from them, so an admin
// changing the split moved the money while this screen kept quoting the old
// numbers. Nothing about the payout may be written down twice.
const PRIZE_STYLE = [
  { place: '1st', key: 'first_pc',  color: '#FB923C' },
  { place: '2nd', key: 'second_pc', color: '#8A9E8D' },
  { place: '3rd', key: 'third_pc',  color: '#A89880' },
]

export default function Leaderboard() {
  const nav = useNavigate()
  const { user } = useAuth()

  const [league,   setLeague]   = useState(null)
  const [rows,     setRows]     = useState([])
  const [pool, setPool] = useState(null)   // { entry_fee, paid, entered, pot }
  const [loading,  setLoading]  = useState(true)
  const [fetchedAt, setFetchedAt] = useState(null)
  const [split, setSplit] = useState(null)
  const [upset, setUpset] = useState(null)
  const [, setTick] = useState(0)   // re-render so "X mins ago" stays honest

  // Standings are recomputed server-side by the sync, not here — so this only
  // ages the label. Re-rendering is cheap; refetching every 30s for 100 players
  // would not be.
  useEffect(() => {
    const id = setInterval(() => setTick(t => t + 1), 30_000)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const lg = await getCurrentLeague()
        if (!lg || !active) return
        const [standings, entries, prizeSplit, potRow] = await Promise.all([
          getStandings(lg.id),
          getMyEntries(),
          getPrizeSplit(),
          getLeaguePot(lg.id),
        ])
        if (!active) return
        setLeague(lg)
        setRows(standings)
        setPool(potRow)
        setSplit(prizeSplit)
        setFetchedAt(Date.now())
        void entries

        // Separate from the Promise.all on purpose. The upset is a garnish;
        // the standings are the page. If gameweek_upsets is missing or errors
        // the leaderboard must still render, so this failure is swallowed
        // rather than allowed to reject alongside the load that matters.
        try {
          const ups = await getUpsets(lg.id)
          if (active && ups.length > 0) setUpset(ups[0])
        } catch (err) {
          console.warn('[leaderboard] upsets unavailable:', err.message)
        }
      } catch (err) {
        console.warn('[leaderboard] load failed:', err.message)
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => { active = false }
  }, [])

  // Asked for, not recomputed. rows.length counts everyone who joined; the
  // money only ever came from the ones who paid.
  const pot     = pool?.pot ?? 0
  const paid    = pool?.paid ?? 0
  const entered = pool?.entered ?? 0
  const owing   = Math.max(0, entered - paid)

  if (loading) return (
    <div className="page fade-in" style={{ alignItems: 'center', justifyContent: 'center', gap: 12, padding: 60 }}>
      <span className="spinner" />
      <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Loading leaderboard…</div>
    </div>
  )

  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingBottom: 88 }}>
      <div style={{ width: '100%', maxWidth: 640, margin: '0 auto' }}>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24 }}>
          <div>
            <BaawaHeader page="leaderboard" />
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
              {league?.name ?? '—'}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <Link className="nav-btn" to="/rules">📖 Rules</Link>
            {/* A guest has no dashboard to go back to; sending them to one
                would bounce them to the login screen and look like a bug. */}
            {user
              ? <button className="nav-btn" onClick={() => nav('/dashboard')}>← Dashboard</button>
              : <Link className="nav-btn" to="/login">Sign in</Link>}
          </div>
        </div>

        {!user && <GuestBanner />}

        {rows.length > 0 && (
          <div style={{
            background: 'var(--clay-bg)', border: '1px solid rgba(56,189,248,0.20)',
            borderRadius: 16, padding: '20px 24px', marginBottom: 24,
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 16 }}>
              <div>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 32, color: 'var(--gold)', lineHeight: 1 }}>
                  ₹{pot.toLocaleString('en-IN')}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>Total prize pool</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 22, color: 'var(--accent)', lineHeight: 1 }}>
                  {paid}
                </div>
                {/* "12 paid" alone cannot be checked against anything. "12 of
                    15 paid" tells the admin who is left to chase, and tells
                    everyone else why the pot is smaller than the group. */}
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                  {owing > 0 ? `paid · ${owing} to come` : 'paid up'}
                </div>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
              {PRIZE_STYLE.map(p => {
                const pc = split?.[p.key]
                return (
                  <div key={p.place} style={{ background: 'var(--card-hover)', borderRadius: 10, padding: '10px 12px', textAlign: 'center' }}>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>{p.place}</div>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 16, color: p.color }}>
                      {pc == null ? '—' : `₹${Math.floor(pot * pc / 100).toLocaleString('en-IN')}`}
                    </div>
                    <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>
                      {pc == null ? '' : `(${pc}%)`}
                    </div>
                  </div>
                )
              })}
            </div>
            <div style={{ fontSize: 10, color: 'var(--text-muted)', textAlign: 'center', marginTop: 8 }}>
              {split ? `Admin ${split.admin_pc}% · ` : ''}all percentages are of the total pot · tied places split the pooled prizes
            </div>
          </div>
        )}

        {upset && <UpsetCard upset={upset} />}

        {rows.length === 0 ? (
          <div style={{ background: 'var(--card)', borderRadius: 16, border: '1px solid var(--border)', padding: '48px 24px', textAlign: 'center' }}>
            <div style={{ fontSize: 32, marginBottom: 12 }}>📭</div>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>No players yet</div>
            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              The leaderboard will appear once players join and scores are calculated.
            </div>
          </div>
        ) : (
          <>
            <div className="lb-grid" style={{
              padding: '0 14px 8px', fontSize: 10, textTransform: 'uppercase',
              letterSpacing: '0.06em', color: 'var(--text-muted)',
            }}>
              <span>#</span><span>Player</span>
              <span className="lb-stat" title="Correct outcomes" style={{ cursor: 'help' }}>✓</span>
              <span className="lb-stat" title="Exact scorelines" style={{ cursor: 'help' }}>🎯</span>
              <span className="lb-stat" title="Points from jokered picks" style={{ cursor: 'help' }}>⚡</span>
              <span style={{ textAlign: 'right' }}>Pts</span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {rows.map(r => {
                // `user?.id` and a guest row's `player_id` are BOTH undefined,
                // and undefined === undefined is true — so signed out, every
                // single row was highlighted and labelled "you". The guest view
                // deliberately omits player_id, so the identity check has to
                // start by asking whether there is an identity at all.
                const isMe  = !!user?.id && r.player_id === user.id
                const isTop = r.rank <= 3
                const medal = { 1: '🥇', 2: '🥈', 3: '🥉' }[r.rank]
                return (
                  <div key={r.player_id} className="lb-grid"
                    onClick={() => nav(`/player/${r.player_id}`)}
                    style={{
                      alignItems: 'center', padding: '13px 14px', borderRadius: 12, cursor: 'pointer',
                      background: isMe ? 'var(--clay-bg)' : isTop ? 'rgba(56,189,248,0.04)' : 'var(--card)',
                      border: isMe ? '1px solid rgba(56,189,248,0.35)'
                            : r.rank === 1 ? '1px solid rgba(251,146,60,0.30)' : '1px solid transparent',
                    }}>
                    <span style={{
                      fontSize: medal ? 22 : 16, fontFamily: medal ? 'inherit' : 'var(--font-mono)',
                      color: medal ? 'var(--gold)' : 'var(--text-muted)',
                    }}>{medal ?? r.rank}</span>

                    {/* The crest sits in a fixed 18px slot whether or not the
                        player has picked a club, so rows stay aligned down the
                        column instead of the names jumping left and right. */}
                    <span style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                      <span style={{ width: 18, flexShrink: 0, display: 'flex' }}>
                        {r.club && <TeamCrest src={r.club_crest} alt={r.club} size={18} />}
                      </span>
                      <span style={{ minWidth: 0 }}>
                      <span style={{
                        fontWeight: 600, fontSize: 'clamp(0.75rem, 3.5vw, 0.875rem)',
                        color: isMe ? 'var(--accent)' : 'var(--text)',
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'block',
                      }}>
                        {r.username}
                        {isMe && <span style={{ fontSize: 10, color: 'var(--accent)', marginLeft: 6, opacity: 0.8 }}>you</span>}
                      </span>
                      {r.full_name && (
                        <span style={{
                          display: 'block', fontSize: 10, color: 'var(--text-muted)',
                          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                          marginTop: 1,
                        }}>{r.full_name}</span>
                      )}
                      {/* Only once there is something to show. Gating this on
                          "has picked" meant that before a single match was
                          scored, whoever had submitted picks displayed
                          "✓ 0 · 🎯 0 · ⚡ 0" and whoever had not displayed
                          nothing — so the line read as a badge some players had
                          and others did not, rather than as a score breakdown.
                          A row of zeroes tells nobody anything. */}
                      {(r.correct_outcomes > 0 || r.exact_scores > 0
                        || r.joker_points > 0 || r.wildcard_saves > 0) && (
                        <span className="lb-inline-stats" style={{
                          fontSize: 10, color: 'var(--text-muted)', marginTop: 2, whiteSpace: 'nowrap',
                        }}>
                          ✓ {r.correct_outcomes} · 🎯 {r.exact_scores} · ⚡ {r.joker_points}
                          {r.wildcard_saves > 0 && <> · 🛡 {r.wildcard_saves}</>}
                        </span>
                      )}
                      {r.wildcard_saves > 0 && (
                        <span className="lb-stat" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                          🛡 {r.wildcard_saves} saved
                        </span>
                      )}
                      </span>
                    </span>

                    <span className="lb-stat" style={{ fontSize: 13, color: 'var(--text-muted)' }}>{r.correct_outcomes || '–'}</span>
                    <span className="lb-stat" style={{ fontSize: 13, color: 'var(--text-muted)' }}>{r.exact_scores || '–'}</span>
                    <span className="lb-stat" style={{ fontSize: 13, color: 'var(--text-muted)' }}>{r.joker_points || '–'}</span>

                    <span style={{
                      fontFamily: 'var(--font-mono)', fontSize: 22, textAlign: 'right',
                      color: r.rank === 1 ? 'var(--gold)' : isMe ? 'var(--accent)' : 'var(--text)',
                    }}>{r.points}</span>
                  </div>
                )
              })}
            </div>

            <p style={{ fontSize: 11, color: 'var(--text-muted)', textAlign: 'center', marginTop: 20 }}>
              {fetchedAt && <>Last updated {agoLabel(fetchedAt)}<br /></>}
              ✓ correct outcome · 🎯 exact scoreline · ⚡ joker points<br />
              tiebreaker: 🎯 then ✓ then ⚡ — level on all four is a shared place, and the prizes split
            </p>
            <p style={{ textAlign: 'center', marginTop: 12 }}>
              <Link to="/rules" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                📖 Scoring rules &amp; how it works →
              </Link>
            </p>
          </>
        )}
      </div>
    </div>
  )
}
