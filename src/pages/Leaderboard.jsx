import { useState, useEffect } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import BaawaHeader from '../components/BaawaHeader'
import TeamCrest from '../components/TeamCrest'
import UpsetCard from '../components/UpsetCard'
import GuestBanner from '../components/GuestBanner'
import { getLeagues, getStandings, getMyEntries, getLeaguePot, prizePlaces, ordinal, getUpsets, getPayouts, pickCurrentLeague } from '../services/predictions'
import { leagueTitle, STATUS_LABEL } from '../utils/league'

/**
 * Per-league standings.
 *
 * The World Cup version recomputed the whole leaderboard in the browser and then
 * wrote the result back to `cache/leaderboard` from the client — so the standings
 * everyone saw were only as fresh, and as correct, as whoever last opened the
 * page. This reads a server-side `standings` view. Nothing is computed here and
 * nothing is written back.
 *
 * Prize percentages are of the TOTAL pot and are read from the league's own
 * prize_pc (0035), one denominator. The old page showed a "distributable" figure of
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

// Colours only, by finishing place. The percentages come from the league's
// prize_pc — they used to live here as constants, and the rupee figures below
// were computed from them, so an admin changing the split moved the money while
// this screen kept quoting the old numbers. Nothing about the payout may be
// written down twice. Places past the fifth reuse the last colour.
const PLACE_COLORS = ['#FB923C', '#8A9E8D', '#A89880', '#7C8B99', '#8C8577']

// Up or down since the last gameweek, as FPL draws it. prev_rank is the rank
// before the current gameweek, worked out by the standings view (0039). A held
// place gets nothing, and so does a league's first gameweek, where prev_rank
// is null because there is no earlier table.
//
// The label is our own bubble, not a `title` tooltip: a title waits the
// better part of a second before it appears on desktop and never appears at
// all on a phone. This one shows at once on hover, and on a tap, which is
// caught here so it does not also open the player's profile. It closes
// itself after a few seconds.
function RankMove({ rank, prev }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const id = setTimeout(() => setOpen(false), 2500)
    return () => clearTimeout(id)
  }, [open])

  if (prev == null || rank == null || prev === rank) return null
  const up = rank < prev
  const n  = Math.abs(prev - rank)
  const label = `${up ? 'Up' : 'Down'} ${n} ${n === 1 ? 'place' : 'places'} since last gameweek`
  const toggle = e => { e.stopPropagation(); setOpen(o => !o) }
  return (
    <span className={`rank-move ${up ? 'up' : 'down'}${open ? ' open' : ''}`}
      role="button" tabIndex={0} aria-label={label}
      onClick={toggle}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(e) } }}>
      <svg viewBox="0 0 10 10" width="9" height="9" aria-hidden="true">
        <path d={up ? 'M2 6.5 L5 3.5 L8 6.5' : 'M2 3.5 L5 6.5 L8 3.5'}
          fill="none" stroke="currentColor" strokeWidth="1.8"
          strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="rank-tip" aria-hidden="true">{label}</span>
    </span>
  )
}

export default function Leaderboard() {
  const nav = useNavigate()
  const { user } = useAuth()

  const [league,   setLeague]   = useState(null)
  const [rows,     setRows]     = useState([])
  const [pool, setPool] = useState(null)   // { entry_fee, paid, entered, pot }
  const [loading,  setLoading]  = useState(true)
  const [fetchedAt, setFetchedAt] = useState(null)
  const [upset, setUpset] = useState(null)
  const [leagues, setLeagues] = useState([])
  const [payouts, setPayouts] = useState(null)
  const [, setTick] = useState(0)   // re-render so "X mins ago" stays honest

  // Standings are recomputed server-side by the sync, not here — so this only
  // ages the label. Re-rendering is cheap; refetching every 30s for 100 players
  // would not be.
  useEffect(() => {
    const id = setInterval(() => setTick(t => t + 1), 30_000)
    return () => clearInterval(id)
  }, [])

  // ── which league are we looking at? ────────────────────────────────────────
  //
  // This used to be getCurrentLeague() and nothing else, which meant the moment
  // a season finished and the next one became active, the season everyone had
  // just played became unreachable — the table switched to an empty one
  // overnight and nobody could see who won. The standings were never lost;
  // there was simply no screen that would show them.
  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const all = await getLeagues()
        if (!active) return
        // Every season anyone can look at. The previous filter kept only
        // 'active' and 'complete', which dropped a league that had merely
        // opened — so with Early Doors finished and Finding Feet still 'open',
        // the new season was not even in the picker and the page silently
        // showed last season instead.
        // Oldest first, so the numbers read 1, 2, 3 down the list.
        const shown = all
          .filter(l => l.status !== 'draft')
          .sort((a, b) => a.sequence - b.sequence)
        setLeagues(shown)

        // The same rule the dashboard and the admin panel use.
        const current = pickCurrentLeague(all)
        if (!current) { setLoading(false); return }

        // The morning after a final, the new league is active and empty. An
        // empty table is the wrong thing to greet anyone with — and it is what
        // a guest following a shared link would see too — so fall back to the
        // most recent completed season. The picker still lets them switch.
        // Only fall back to last season when the current one has nobody in it
        // at all — the morning after a final, before anyone has joined. Once a
        // single player has entered, the new league is the right thing to show.
        const rows0 = await getStandings(current.id)
        if (!active) return
        // The most recent finished season, now that the list runs oldest first.
        const done = [...shown].reverse().find(l => l.status === 'complete')
        setLeague(rows0.length === 0 && done ? done : current)
      } catch (err) {
        console.warn('[leaderboard] could not list leagues:', err.message)
        setLoading(false)
      }
    })()
    return () => { active = false }
  }, [])

  // ── and its data ──────────────────────────────────────────────────────────
  useEffect(() => {
    if (!league) return
    let active = true
    setLoading(true)
    ;(async () => {
      try {
        const [standings, entries, potRow] = await Promise.all([
          getStandings(league.id),
          getMyEntries(),
          getLeaguePot(league.id),
        ])
        if (!active) return
        setRows(standings)
        setPool(potRow)
        setFetchedAt(Date.now())
        void entries

        // The money, for a season that is over. Members only — execute on
        // league_payouts is revoked from anon, so this would fail for a guest
        // and there is no reason to ask.
        setPayouts(null)
        if (league.status === 'complete' && user) {
          try {
            const rows2 = await getPayouts(league.id)
            if (active) setPayouts(rows2)
          } catch (err) {
            console.warn('[leaderboard] payouts unavailable:', err.message)
          }
        }

        // Separate from the Promise.all on purpose. The upset is a garnish;
        // the standings are the page. If gameweek_upsets is missing or errors
        // the leaderboard must still render, so this failure is swallowed
        // rather than allowed to reject alongside the load that matters.
        setUpset(null)
        try {
          const ups = await getUpsets(league.id)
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
  }, [league, user])

  // Asked for, not recomputed. rows.length counts everyone who joined; the
  // money only ever came from the ones who paid.
  const pot     = pool?.pot ?? 0
  const places  = prizePlaces(league)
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
            {/* With one season there is no picker, so the name has to live
                here. With several the picker below already says it, and
                printing it twice reads like a stutter. */}
            {leagues.length <= 1 && (
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                {league ? leagueTitle(league.sequence, league.name) : '—'}
              </div>
            )}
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

        {/* Seasons. This was a row of pills, which was fine at two and will
            not be fine at six — they wrapped onto a second line and pushed the
            pot card down the page. A select stays one control however many
            seasons the group plays. */}
        {leagues.length > 1 && (
          <div style={{ marginBottom: 16 }}>
            <select
              className="input"
              value={league?.id ?? ''}
              onChange={e => {
                const next = leagues.find(l => String(l.id) === e.target.value)
                if (next) setLeague(next)
              }}
              style={{ width: '100%', fontSize: 13.5 }}
            >
              {leagues.map(l => (
                <option key={l.id} value={l.id}>
                  {leagueTitle(l.sequence, l.name)}{STATUS_LABEL[l.status] ? ` · ${STATUS_LABEL[l.status]}` : ''}
                </option>
              ))}
            </select>
            {/* Say it on the screen where the absence is noticed. A player who
                has not paid is not on this table, and without a line here that
                looks like the app losing them. */}
            <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 6, textAlign: 'center' }}>
              {league?.status === 'complete'
                ? 'Final table · every entry'
                : 'Paid entries only — the table matches the payout'}
            </div>
          </div>
        )}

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

            {/* One card per paid place, however many the league pays. Five fit
                one row at phone width only with the tighter padding and type. */}
            <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.max(places.length, 1)}, minmax(0, 1fr))`, gap: places.length > 3 ? 6 : 8 }}>
              {places.map((pc, i) => (
                <div key={i} style={{ background: 'var(--card-hover)', borderRadius: 10, padding: places.length > 3 ? '10px 4px' : '10px 12px', textAlign: 'center', minWidth: 0 }}>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>{ordinal(i + 1)}</div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: places.length > 3 ? 13 : 16, color: PLACE_COLORS[Math.min(i, PLACE_COLORS.length - 1)], whiteSpace: 'nowrap' }}>
                    ₹{Math.floor(pot * pc / 100).toLocaleString('en-IN')}
                  </div>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>({pc}%)</div>
                </div>
              ))}
            </div>
            <div style={{ fontSize: 10, color: 'var(--text-muted)', textAlign: 'center', marginTop: 8 }}>
              {league?.admin_pc != null ? `Admin ${league.admin_pc}% · ` : ''}all percentages are of the total pot · tied places split the pooled prizes
            </div>
          </div>
        )}

        {/* What each player is actually owed. Shown only when the season is
            over and only to members — the standings are public, the money is
            between the people who paid into it.

            Read from league_payouts(), the same function the admin pays from,
            so the number on screen cannot drift from the number in the bank.
            That is the whole point of putting it here: transparency is worth
            nothing if it is a second, hand-typed copy. */}
        {payouts && payouts.length > 0 && (
          <div style={{
            background: 'var(--card)', border: '1px solid var(--border)',
            borderRadius: 14, padding: '16px 18px', marginBottom: 16,
          }}>
            <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.08em',
                          color: 'var(--gold)', marginBottom: 12 }}>
              Final payouts · {leagueTitle(league?.sequence, league?.name)}
            </div>
            {payouts.filter(p => p.payout > 0).map((p, i) => (
              <div key={p.player_id ?? `x${i}`} style={{
                display: 'flex', alignItems: 'baseline', gap: 10,
                padding: '7px 0',
                borderTop: i === 0 ? 'none' : '1px solid var(--border)',
              }}>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12,
                               color: 'var(--text-muted)', width: 24 }}>
                  {p.rank ?? '·'}
                </span>
                <span style={{ flex: 1, fontSize: 13.5, minWidth: 0, overflow: 'hidden',
                               textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {p.username}
                </span>
                {p.points != null && (
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{p.points} pts</span>
                )}
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 15, color: 'var(--gold)' }}>
                  ₹{p.payout.toLocaleString('en-IN')}
                </span>
              </div>
            ))}
            <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 10 }}>
              Tied places pool their prizes and split them equally · paid entries only
            </div>
          </div>
        )}

        {upset && <UpsetCard upset={upset} />}

        {rows.length === 0 ? (
          <div style={{ background: 'var(--card)', borderRadius: 16, border: '1px solid var(--border)', padding: '48px 24px', textAlign: 'center' }}>
            <div style={{ fontSize: 32, marginBottom: 12 }}>📭</div>
            {/* Two different empty tables that used to read the same. "No
                players yet" in front of a league fifteen people have joined is
                simply untrue, and it hides the actual reason. */}
            <div style={{ fontWeight: 600, marginBottom: 6 }}>
              {entered > 0 ? 'Nobody has paid in yet' : 'No players yet'}
            </div>
            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              {entered > 0
                ? `${entered} ${entered === 1 ? 'player has' : 'players have'} joined. The table lists paid entries, so it fills up as the money comes in.`
                : 'The leaderboard will appear once players join and scores are calculated.'}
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
                  <div key={r.player_id ?? r.username} className="lb-grid"
                    onClick={() => { if (r.player_id) nav(`/player/${r.player_id}`) }}
                    style={{
                      alignItems: 'center', padding: '13px 14px', borderRadius: 12,
                      cursor: r.player_id ? 'pointer' : 'default',
                      background: isMe ? 'var(--clay-bg)' : isTop ? 'rgba(56,189,248,0.04)' : 'var(--card)',
                      border: isMe ? '1px solid rgba(56,189,248,0.35)'
                            : r.rank === 1 ? '1px solid rgba(251,146,60,0.30)' : '1px solid transparent',
                    }}>
                    <span className="lb-rank">
                      <span style={{
                        fontSize: medal ? 22 : 16, fontFamily: medal ? 'inherit' : 'var(--font-mono)',
                        color: medal ? 'var(--gold)' : 'var(--text-muted)',
                      }}>{medal ?? r.rank}</span>
                      <RankMove rank={r.rank} prev={r.prev_rank} />
                    </span>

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
