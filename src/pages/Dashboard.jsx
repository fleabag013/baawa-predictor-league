import { useState, useEffect } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import BaawaHeader from '../components/BaawaHeader'
import { signOut, changeUsername, setTagline, updateClub } from '../services/auth'
import TeamCrest from '../components/TeamCrest'
import ClubStrip from '../components/ClubStrip'
import ClubBackdrop from '../components/ClubBackdrop'
import {
  getCurrentLeague, getLeagueMatches, getMyPredictions, getMyChips,
  getStandings, getMyEntries, joinLeague, isMatchLocked, getClubs, getLeaguePot,
} from '../services/predictions'
import { withTimeout } from '../utils/promise'
import { leagueTitle } from '../utils/league'

/**
 * The hub. Laid out like the World Cup dashboard, because that layout was
 * right: three stat tiles, then status banners for anything needing attention,
 * then full-width rows that say where they go and why.
 *
 * Changed for this season: two chips instead of one, bonus picks gone, and the
 * league banner names the current league rather than the tournament.
 */
const LOAD_TIMEOUT_MS = 8000

export default function Dashboard() {
  const nav = useNavigate()
  const { user, profile, profileError, hasPaid, isAdmin } = useAuth()

  // Hydrate from the last visit so the page paints immediately instead of
  // showing a spinner on every navigation. The cached copy is replaced the
  // moment the real data lands; it is a head start, never the source of truth.
  const cached = readCache()
  const [league,  setLeague]  = useState(cached?.league ?? null)
  const [stats,   setStats]   = useState(cached?.stats ?? null)
  const [joined,  setJoined]  = useState(cached?.joined ?? false)
  const [loading, setLoading] = useState(!cached)
  const [notice,  setNotice]  = useState('')
  const [paid,    setPaid]    = useState(false)

  useEffect(() => {
    let active = true
    ;(async () => {
      // Without setLoading(false) this returned with the spinner still up and
      // nothing ever taking it down — one of the three ways the app "would not
      // open".
      if (!user?.id) { setLoading(false); return }
      try {
        // Bounded. supabase-js rejects when a request fails, but a connection
        // that hangs open never settles at all, and this whole block sits
        // behind `loading` — so a stalled phone network meant a spinner that
        // ran until the app was killed. Now it ends in the catch, and the page
        // renders whatever the cache had.
        const lg = await withTimeout(getCurrentLeague(), LOAD_TIMEOUT_MS)
        if (!lg || !active) { setLoading(false); return }
        const [matches, entries, standings, potRow] = await withTimeout(Promise.all([
          getLeagueMatches(lg.id), getMyEntries(), getStandings(lg.id), getLeaguePot(lg.id),
        ]), LOAD_TIMEOUT_MS)
        const [preds, chips] = await withTimeout(Promise.all([
          getMyPredictions(matches.map(m => m.id), user.id),
          getMyChips(lg.id, user.id),
        ]), LOAD_TIMEOUT_MS)
        if (!active) return

        const now  = Date.now()
        const open = matches.filter(m => !isMatchLocked(m, now))
        const me   = standings.find(r => r.player_id === user.id)
        const nextGw = open.length ? Math.min(...open.map(m => m.gameweek)) : null
        const gwOpen = open.filter(m => m.gameweek === nextGw)

        const myEntry = entries.find(e => e.league_id === lg.id)
        setLeague(lg)
        setJoined(!!myEntry)
        setPaid(myEntry?.paid === true)
        const nextStats = {
          points:    me?.points ?? 0,
          rank:      me?.rank ?? null,
          // Paid entries, not everyone who joined. standings ranks all
          // entries, but league_payouts() only ranks the ones who paid — so
          // "1 / 6" was counting five people who cannot win anything. Same
          // mistake the prize pool made before 0025.
          players:   potRow?.paid ?? standings.length,
          picksMade: open.filter(m => preds[m.id]).length,
          openCount: open.length,
          nextGw,
          gwMatches: gwOpen.length,
          chips:     chips[nextGw] ?? {},
          jokerMatch:    matches.find(m => m.id === chips[nextGw]?.joker),
          wildcardMatch: matches.find(m => m.id === chips[nextGw]?.wildcard),
        }
        setStats(nextStats)
        writeCache({ league: lg, stats: nextStats, joined: !!myEntry })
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

  // A bare spinner on a dark page is indistinguishable from a crash, which is
  // precisely how a slow load got reported as "the app is not opening".
  if (loading) return (
    <div className="page fade-in" style={{ alignItems: 'center', justifyContent: 'center', gap: 14 }}>
      <span className="spinner" />
      <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Loading your dashboard…</div>
    </div>
  )

  const allIn = stats && stats.openCount > 0 && stats.picksMade === stats.openCount
  const left  = stats ? stats.openCount - stats.picksMade : 0

  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingBottom: 88 }}>
      <div style={{ width: '100%', maxWidth: 560, margin: '0 auto' }}>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 22 }}>
          <div>
            <BaawaHeader page="dashboard" />
            <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 2 }}>
              {profile?.username ?? '—'}{league ? ` · ${leagueTitle(league.sequence, league.name)}` : ''}
            </div>
          </div>
          <button className="nav-btn" onClick={async () => { await signOut(); nav('/') }}>Sign out</button>
        </div>

        {profileError && <Alert tone="bad">{profileError}</Alert>}
        {notice        && <Alert tone="bad">{notice}</Alert>}

        <WelcomeCard joined={joined} paid={paid} onNotice={setNotice} />

        {/* Directly under the welcome card, so the badge you pick on the line
            above turns into something on the line below. */}
        <ClubStrip club={profile?.club} crest={profile?.club_crest} />

        {!league ? (
          <Panel>
            <Empty glyph="⏳" title="No league yet"
              body="The first league opens once fixtures are synced." />
          </Panel>
        ) : !joined ? (
          <>
            <Panel>
              <Empty glyph="🎟" title={`Join ${leagueTitle(league.sequence, league.name)}`}
                body={`Entry ₹${league.entry_fee}. Entries close when the first match kicks off.`} />
              <button className="btn btn-primary" onClick={handleJoin} style={{ marginTop: 14 }}>
                Join this league
              </button>
            </Panel>

            {/* This branch used to be the join card and nothing else — no
                navigation at all. The moment a season ended and the next one
                appeared, every player in the league had a dashboard that was a
                dead end: they had not joined the new one, so they could not
                reach the leaderboard, the table or the rules, and the season
                they had just finished was unreachable from the app entirely.
                A screen asking for a decision still has to let you leave it. */}
            <div className="nav-grid" style={{ marginTop: 12 }}>
              <NavTile art="/tiles/medals.webp" to="/leaderboard" glyph="📊" title="Leaderboard"
                sub="Last season's final table & payouts" />
              <NavTile art="/tiles/trophy.webp" to="/table" glyph="🏆" title="PL Table"
                sub="The real one, your club marked" />
              <NavTile art="/tiles/whistle.webp" to="/rules" glyph="📖" title="Rules" wide
                sub="Scoring, chips, tiebreaks & prizes" />
            </div>
          </>
        ) : (!hasPaid && !isAdmin) ? (
          <>
            <Panel>
              <Empty glyph="🔒" title="Pay to play"
                body={`Entry is ₹${league.entry_fee}. Until the admin marks you paid you can see the leaderboard and the rules, but you cannot make picks.`} />
              <Link className="btn btn-primary" to="/payment"
                style={{ display: 'block', textAlign: 'center', marginTop: 14 }}>
                How to pay →
              </Link>
            </Panel>

            <div className="nav-grid" style={{ marginTop: 12 }}>
              <NavTile art="/tiles/medals.webp" to="/leaderboard" glyph="📊" title="Leaderboard"
                sub="Standings & the pot — open to everyone" />
              <NavTile art="/tiles/trophy.webp" to="/table" glyph="🏆" title="PL Table"
                sub="The real one, your club marked" />
              <NavTile art="/tiles/whistle.webp" to="/rules" glyph="📖" title="Rules" wide
                sub="Scoring, chips, tiebreaks & prizes" />
            </div>

            <div style={{ textAlign: 'center', marginTop: 26 }}>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', letterSpacing: '.04em' }}>
                BPL 2026-27 · Baawa Predictor League
              </div>
            </div>
          </>
        ) : (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, marginBottom: 14 }}>
              <Tile value={stats.points} label="Points" accent="var(--gold)"
                to={`/history/${league.id}/${profile?.username ?? ''}`} />
              {/* Straight to the form, not to a list of what is missing. The
                  number is already the list; tapping it should let you do
                  something about it. */}
              <Tile
                value={allIn ? '✓' : left}
                sub={allIn ? `${stats.picksMade}/${stats.openCount}` : `of ${stats.openCount}`}
                label={allIn ? 'All in!' : 'Picks left'}
                accent="var(--accent)" to="/predictions" />
              <Tile value={stats.rank ? `${stats.rank}` : '–'}
                sub={`/ ${stats.players}`} label="Rank" accent="var(--accent)"
                to="/leaderboard" />
            </div>

            {stats.nextGw != null && (
              <div className="chip-row">
                <ChipTile glyph="⚡" kind="Joker" match={stats.jokerMatch} gw={stats.nextGw} />
                <ChipTile glyph="🛡" kind="Wildcard" match={stats.wildcardMatch} gw={stats.nextGw} />
              </div>
            )}

            {/* Eight tiles is four clean rows. Admin is the ninth and would
                leave a hole, so it takes the full width instead. */}
            <div className="nav-grid">
              <NavTile art="/tiles/ball.webp" to="/predictions" glyph="⚽" title="Predictions"
                sub="Scores · joker & wildcard" />
              <NavTile art="/tiles/teamsheet.webp" to="/picks-left" glyph="📋" title="Picks Left"
                sub={left > 0 ? `${left} match${left === 1 ? '' : 'es'} still open` : 'Everything is picked'} />
              <NavTile art="/tiles/medals.webp" to="/leaderboard" glyph="📊" title="Leaderboard"
                sub="Standings, pot & your rank" />
              <NavTile art="/tiles/dugout.webp" to="/sidelines" glyph="💬" title="Sidelines"
                sub="Banter & locked pick sheets" />
              <NavTile art="/tiles/pitch.webp" to="/fixtures" glyph="📅" title="Matches"
                sub="Every fixture, by gameweek" />
              <NavTile art="/tiles/trophy.webp" to="/table" glyph="🏆" title="PL Table"
                sub="The real one, your club marked" />
              <NavTile art="/tiles/shirt.webp" to={`/player/${user.id}`} glyph="👤" title="Your Profile"
                sub="Past leagues & career points" />
              <NavTile art="/tiles/whistle.webp" to="/rules" glyph="📖" title="Rules"
                sub="Scoring, chips & prizes" />
              {profile?.is_admin && (
                <NavTile to="/admin" glyph="🔧" title="Admin" accent wide
                  sub="Payments, corrections, payouts & league setup" />
              )}
            </div>

            <div style={{ textAlign: 'center', marginTop: 26 }}>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', letterSpacing: '.04em' }}>
                BPL 2026-27 · Baawa Predictor League
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}


// ── welcome card ─────────────────────────────────────────────────────────────

/**
 * Your name, your battle cry, and whether you're square with the pot.
 * The tagline is the bit with personality, so it edits in place rather than
 * hiding behind a settings screen.
 */
function WelcomeCard({ joined, paid, onNotice }) {
  const { user, profile, refreshProfile } = useAuth()
  const [editing, setEditing] = useState(null)     // 'name' | 'cry' | 'club' | null
  const [draft,   setDraft]   = useState('')
  const [busy,    setBusy]    = useState(false)
  const [clubs,   setClubs]   = useState([])

  // The club list drives both the picker and the crest lookup, so one fetch
  // covers both. A failure leaves the badge as initials rather than breaking
  // the card — TeamCrest already falls back that way.
  useEffect(() => {
    let active = true
    getClubs().then(c => { if (active) setClubs(c) })
      .catch(err => console.warn('[dashboard] club list unavailable:', err.message))
    return () => { active = false }
  }, [])

  function begin(what) {
    setDraft(
      what === 'name' ? (profile?.username ?? '')
      : what === 'club' ? (profile?.club ?? '')
      : (profile?.tagline ?? ''))
    setEditing(what)
  }

  async function save() {
    setBusy(true)
    try {
      if (editing === 'name') await changeUsername(user.id, draft)
      else if (editing === 'club') await updateClub(user.id, draft)
      else                    await setTagline(user.id, draft)
      await refreshProfile()
      setEditing(null)
    } catch (err) { onNotice(err.message) }
    finally { setBusy(false) }
  }

  const bg = profile?.profile_background

  // Your own picture wins over the club's ground — you chose one, the other is
  // a default. Both are validated by safe_image_url() in the database before
  // they can reach this line.
  const club     = clubs.find(c => c.name === profile?.club)
  const backdrop = bg ? null : club?.backdrop

  return (
    <div style={{
      position: 'relative', overflow: 'hidden',
      background: bg ? `linear-gradient(rgba(13,17,23,.72), rgba(13,17,23,.88)), url(${bg}) center/cover`
                     : 'var(--card)',
      border: '1px solid var(--border)', borderRadius: 18,
      padding: '22px 24px', marginBottom: 16,
    }}>
      <ClubBackdrop url={backdrop} credit={club?.backdrop_credit} />

      {/* Everything below sits above the two backdrop layers. */}
      <div style={{ position: 'relative', zIndex: 2 }}>
      <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Welcome back,</div>

      {editing === 'name' ? (
        <EditRow value={draft} onChange={setDraft} onSave={save} onCancel={() => setEditing(null)}
          busy={busy} placeholder="username" big />
      ) : (
        <div style={{
          fontSize: 40, fontWeight: 700, lineHeight: 1.1, color: 'var(--accent)', margin: '2px 0 6px',
        }}>{profile?.username ?? '—'}</div>
      )}

      {editing === 'cry' ? (
        <EditRow value={draft} onChange={setDraft} onSave={save} onCancel={() => setEditing(null)}
          busy={busy} placeholder="your battle cry" />
      ) : (
        <div onClick={() => begin('cry')} style={{
          fontFamily: "'Instrument Serif', serif", fontStyle: 'italic',
          fontSize: 19, color: profile?.tagline ? 'var(--bone)' : 'var(--text-muted)',
          cursor: 'pointer', marginBottom: 14,
        }}>
          {profile?.tagline || 'add a battle cry…'}
        </div>
      )}

      {/* Club badge, above the status row and the Change Username button.
          Uses the same click-to-edit pattern as the username and the battle
          cry, so the card has one interaction, not three. */}
      {editing === 'club' ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
          <select className="input" style={{ flex: 1, minWidth: 150 }} value={draft}
            onChange={e => setDraft(e.target.value)}>
            <option value="">No club</option>
            {clubs.map(c => <option key={c.name} value={c.name}>{c.name}</option>)}
          </select>
          <button className="nav-btn" style={{ fontSize: 12 }} disabled={busy} onClick={save}>
            {busy ? 'Saving…' : 'Save'}
          </button>
          <button className="nav-btn" style={{ fontSize: 12, color: 'var(--text-muted)' }}
            onClick={() => setEditing(null)}>Cancel</button>
        </div>
      ) : (
        <div onClick={() => begin('club')}
          style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14, cursor: 'pointer' }}>
          <TeamCrest
            src={clubs.find(c => c.name === profile?.club)?.crest}
            alt={profile?.club ?? '—'} size={22} />
          <span style={{ fontSize: 13, color: profile?.club ? 'var(--bone)' : 'var(--text-muted)' }}>
            {profile?.club || 'pick your club…'}
          </span>
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        {joined && (
          <span style={{
            fontSize: 12, fontWeight: 700, letterSpacing: '.04em',
            padding: '5px 14px', borderRadius: 20,
            background: paid ? 'var(--clay-bg)' : 'transparent',
            border: `1px solid ${paid ? 'rgba(56,189,248,.45)' : 'var(--border)'}`,
            color: paid ? 'var(--accent)' : 'var(--text-muted)',
          }}>{paid ? '✓ PAID' : 'UNPAID'}</span>
        )}
        <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
          {joined
            ? (paid
                ? "You're in the league!"
                : <Link to="/payment" style={{ color: 'var(--accent)' }}>Pay up to be eligible for prizes →</Link>)
            : 'Not in this league yet.'}
        </span>
        <button className="nav-btn" style={{ fontSize: 12, marginLeft: 'auto' }}
          onClick={() => begin('name')}>✏️ Change Username</button>
      </div>
      </div>
    </div>
  )
}

function EditRow({ value, onChange, onSave, onCancel, busy, placeholder, big }) {
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '4px 0 10px' }}>
      <input className="input" autoFocus value={value} placeholder={placeholder}
        onChange={e => onChange(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') onSave(); if (e.key === 'Escape') onCancel() }}
        style={{ flex: 1, fontSize: big ? 22 : 15, padding: '8px 12px' }} />
      <button className="nav-btn" onClick={onSave} disabled={busy} style={{ fontSize: 12 }}>save</button>
      <button className="nav-btn" onClick={onCancel} style={{ fontSize: 12 }}>cancel</button>
    </div>
  )
}

// ── session cache ────────────────────────────────────────────────────────────

/**
 * A head start, never the source of truth. Paints the dashboard from the last
 * visit so navigating back doesn't flash a spinner; the real data replaces it
 * as soon as it lands.
 *
 * Wrapped in try/catch because sessionStorage throws outright in some private
 * browsing modes, and a cache miss must never be able to take the page down.
 */
export const CACHE_KEY = 'bpl_dash'

// localStorage, not sessionStorage.
//
// sessionStorage dies with the tab, and a phone home-screen app is a tab that
// gets killed constantly — so in practice every single open was a cold one,
// staring at a spinner while three round trips completed. localStorage
// survives, so every open after the first paints immediately.
//
// Bounded, because a stale dashboard is worse than a slow one: a cache from
// last week would show last week's points as though they were current. Six
// hours is comfortably inside a gameweek and comfortably outside a match.
// It is still only a head start — the real data replaces it the moment it
// lands, exactly as before.
const CACHE_MAX_AGE_MS = 6 * 60 * 60 * 1000

function readCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return null
    const { at, value } = JSON.parse(raw)
    if (!at || Date.now() - at > CACHE_MAX_AGE_MS) return null
    return value
  } catch { return null }
}

function writeCache(value) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), value }))
  } catch { /* ignore */ }
}

// ── pieces ───────────────────────────────────────────────────────────────────

/** Each tile goes somewhere: points to your breakdown, picks to what you owe,
 *  rank to the table. A number you can't act on is just decoration. */
function Tile({ value, sub, label, accent, to }) {
  const nav = useNavigate()
  return (
    <div
      onClick={to ? () => nav(to) : undefined}
      style={{
        background: 'var(--card)', border: '1px solid var(--border)',
        borderRadius: 14, padding: '16px 10px', textAlign: 'center',
        cursor: to ? 'pointer' : 'default', transition: 'border-color .15s, transform .15s',
      }}
      onMouseEnter={e => { if (to) { e.currentTarget.style.borderColor = 'var(--accent)'; e.currentTarget.style.transform = 'translateY(-1px)' } }}
      onMouseLeave={e => { if (to) { e.currentTarget.style.borderColor = 'var(--border)'; e.currentTarget.style.transform = 'none' } }}>
      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 30, lineHeight: 1, color: accent ?? 'var(--text)' }}>
        {value}
      </div>
      {sub && <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>{sub}</div>}
      <div style={{
        fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.08em',
        color: 'var(--text-muted)', marginTop: 6,
      }}>{label}</div>
    </div>
  )
}

/**
 * Where this gameweek's chip is, in half a row.
 *
 * The kind is on its own line so it stays readable at half width; the fixture
 * goes underneath and is allowed to wrap, because truncating "Man United vs
 * Ipswich Town" to "Man United vs Ips…" would hide the half that tells you
 * whether the chip is on the right game.
 */
function ChipTile({ glyph, kind, match, gw }) {
  const placed = !!match
  return (
    <div className="chip-cell" style={{
      background: placed ? 'var(--ember-bg)' : 'var(--card)',
      borderColor: placed ? 'rgba(251,146,60,0.25)' : 'var(--border)',
    }}>
      <span className="chip-head" style={{ color: placed ? 'var(--gold)' : 'var(--text)' }}>
        <span aria-hidden="true">{glyph}</span>{kind}
      </span>
      <span className="chip-sub" style={{ color: placed ? 'var(--gold)' : 'var(--text-muted)' }}>
        {placed ? `${match.home} v ${match.away}` : `unused · GW ${gw}`}
      </span>
    </div>
  )
}

/**
 * A destination, as a square.
 *
 * `art` takes an image URL and renders it faded behind the label, for when
 * there is licensed artwork to put here. Deliberately an <img> and not a CSS
 * background: building `url(${...})` out of a string is exactly how the
 * profile_background injection got in, and this must not reopen it.
 */
function NavTile({ to, glyph, title, sub, accent, wide, art }) {
  return (
    <Link to={to} className={wide ? 'nav-tile nav-tile-wide' : 'nav-tile'}>
      {art
        ? <img className="nav-tile-art" src={art} alt="" aria-hidden="true" />
        : <span className="nav-tile-ghost" aria-hidden="true">{glyph}</span>}
      <span className="nav-tile-title" style={accent ? { color: 'var(--gold)' } : undefined}>
        {title}
      </span>
      <span className="nav-tile-sub">{sub}</span>
    </Link>
  )
}

function Panel({ children }) {
  return <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 14, padding: '20px 22px' }}>{children}</div>
}
function Empty({ glyph, title, body }) {
  return (
    <div style={{ textAlign: 'center', padding: '16px 0' }}>
      <div style={{ fontSize: 34, marginBottom: 10 }}>{glyph}</div>
      <div style={{ fontWeight: 600, fontSize: 16, marginBottom: 5 }}>{title}</div>
      <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>{body}</div>
    </div>
  )
}
function Alert({ tone, children }) {
  return (
    <p style={{
      fontSize: 12, marginBottom: 12, padding: '9px 13px', borderRadius: 8,
      background: tone === 'bad' ? 'rgba(244,63,94,0.1)' : 'rgba(34,197,94,0.1)',
      color: tone === 'bad' ? 'var(--red)' : 'var(--pine)',
    }}>{children}</p>
  )
}
