import { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import BaawaHeader from '../../components/BaawaHeader'
import { getLeagues, getLeagueMatches, formatCountdown, pickCurrentLeague
} from '../../services/predictions'
import { pickActiveGameweek, gameweekLocksAt } from '../../utils/gameweek'
import { leagueTitle, STATUS_LABEL } from '../../utils/league'
import {
  roster, setPaid, setAdmin, setEntryFee, setLeagueStatus,
  correctScore, rescore, publishPicks, getPickStatus, getPayouts,
  markForDeletion, cancelDeletion, purgePlayer, resetPin, moveMatch, unpinMatch,
} from '../../services/admin'

/**
 * Admin panel.
 *
 * No separate admin password. The World Cup gated this behind a passphrase kept
 * in localStorage, which protected the screen but not the data — the writes
 * themselves went through a service-role endpoint that would have obeyed anyone
 * who found it. Here the screen is open and the DATABASE refuses non-admins, so
 * the security is in the same place as the truth.
 */

const TABS = ['Players', 'Results', 'League', 'Payouts']

export default function AdminPanel() {
  const nav = useNavigate()
  const { profile } = useAuth()

  const [tab,      setTab]      = useState('Players')
  const [leagues,  setLeagues]  = useState([])
  const [leagueId, setLeagueId] = useState(null)
  const [busy,     setBusy]     = useState(false)
  const [notice,   setNotice]   = useState('')
  const [error,    setError]    = useState('')

  useEffect(() => {
    getLeagues().then(ls => {
      setLeagues(ls)
      // ls[0] is league ONE, so the old fallback opened the admin panel on a
      // finished season whenever the current league was merely 'open'.
      setLeagueId(prev => prev ?? pickCurrentLeague(ls)?.id ?? null)
    }).catch(e => setError(e.message))
  }, [])

  const run = useCallback(async (fn, msg) => {
    setBusy(true); setError(''); setNotice('')
    try { const r = await fn(); setNotice(typeof msg === 'function' ? msg(r) : msg) }
    catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }, [])

  if (profile && !profile.is_admin) {
    return (
      <Shell nav={nav}>
        <Card>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: 0 }}>
            This page is for admins. Nothing here would work for you anyway — the
            database refuses the writes, not just the screen.
          </p>
        </Card>
      </Shell>
    )
  }

  const league = leagues.find(l => l.id === leagueId)

  return (
    <Shell nav={nav}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        <select className="input" value={leagueId ?? ''} style={{ flex: 1, minWidth: 160 }}
          onChange={e => setLeagueId(Number(e.target.value))}>
          {leagues.map(l => (
            <option key={l.id} value={l.id}>{leagueTitle(l.sequence, l.name)} · GW{l.first_gw}–{l.last_gw} · {STATUS_LABEL[l.status] ?? l.status}</option>
          ))}
        </select>
      </div>

      <div style={{ display: 'flex', gap: 6, marginBottom: 16, overflowX: 'auto' }}>
        {TABS.map(t => (
          <button key={t} onClick={() => setTab(t)}
            style={{
              padding: '6px 14px', borderRadius: 20, fontSize: 12, fontWeight: 600,
              whiteSpace: 'nowrap', cursor: 'pointer',
              border: `1px solid ${tab === t ? 'var(--clay)' : 'var(--border)'}`,
              background: tab === t ? 'var(--clay-bg)' : 'var(--card)',
              color: tab === t ? 'var(--clay)' : 'var(--text-muted)',
            }}>{t}</button>
        ))}
      </div>

      {notice && <Banner tone="ok">{notice}</Banner>}
      {error  && <Banner tone="bad">{error}</Banner>}

      {leagueId && tab === 'Players' && <PlayersTab leagueId={leagueId} run={run} busy={busy} />}
      {leagueId && tab === 'Results' && <ResultsTab leagueId={leagueId} run={run} busy={busy} />}
      {leagueId && tab === 'League'  && <LeagueTab  league={league} run={run} busy={busy} />}
      {leagueId && tab === 'Payouts' && <PayoutsTab leagueId={leagueId} />}
    </Shell>
  )
}

// ── Players ──────────────────────────────────────────────────────────────────

/**
 * Everyone in the game.
 *
 * This listed ENTRIES before, which meant it listed only people who had already
 * joined a league — and since the payment gate blocks the join button, that was
 * nobody but the admin. A signup with no entry was invisible and had no row to
 * tick paid, so it could never stop being invisible. It lists PLAYERS now, with
 * the entry left-joined, and "mark paid" creates the entry when there isn't one.
 */
function PlayersTab({ leagueId, run, busy }) {
  const [rows,    setRows]    = useState([])
  const [chase,   setChase]   = useState([])
  const [matches, setMatches] = useState([])
  // Which player is mid-removal, and whether the final confirm is showing.
  const [confirming, setConfirming] = useState(null)
  // The freshly-issued PIN, shown once. Never persisted anywhere.
  const [issued, setIssued] = useState(null)
  const [pinConfirm, setPinConfirm] = useState(null)
  // The PIN used to appear in a card BELOW the whole roster. With thirty
  // players that is a long scroll away from the button that was pressed, so
  // the admin saw the "PIN was reset" banner at the top, saw no PIN, and
  // reasonably concluded the reset had failed — when in fact the old PIN was
  // already dead and the only copy of the new one was off-screen. It now
  // opens inside the player's own row, and is scrolled to.
  const issuedRef = useRef(null)
  useEffect(() => {
    if (issued) issuedRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [issued])

  const reload = useCallback(() => {
    roster(leagueId).then(setRows).catch(() => {})
    getPickStatus(leagueId).then(setChase).catch(() => {})
    getLeagueMatches(leagueId).then(setMatches).catch(() => {})
  }, [leagueId])
  useEffect(reload, [reload])

  // The live gameweek, from the same helper the Predictions page uses to decide
  // which tab to open on. Chasing people for gameweeks that have not opened yet
  // is noise: before this the card listed every unplayed gameweek in the league
  // at once, so one player who had picked nothing appeared five times and the
  // list said nothing about who was actually about to miss a deadline.
  const activeGw = pickActiveGameweek(matches)
  const locksAt  = activeGw != null ? gameweekLocksAt(matches, activeGw) : null
  const msToLock = locksAt ? locksAt.getTime() - Date.now() : null

  // Paid entries only. An unpaid player's picks are refused by the database, so
  // chasing them for picks is chasing the wrong thing: what they owe is the
  // entry fee, and the Players card above says so. pick_status lists every
  // entry, paid or not, so the filter is here, against the same roster.
  const paidIds = new Set(rows.filter(r => r.paid && !r.pendingDeleteAt).map(r => r.playerId))
  const owing = chase
    .filter(c => paidIds.has(c.player_id) && c.picks_left > 0 && c.gameweek === activeGw)
    .sort((a, b) => b.picks_left - a.picks_left || a.username.localeCompare(b.username))
  const active  = rows.filter(r => !r.pendingDeleteAt)
  const pending = rows.filter(r =>  r.pendingDeleteAt)
  // Three groups, because they need three different things from the admin.
  // Paid: nothing. Joined but unpaid: chasing for money, they have asked to play.
  // Not entered: nothing yet, they have not asked. The old single list counted
  // the last two together as "waiting on you", which put 25 people who had
  // never joined into the same number as the 5 who had.
  const renderPlayer = r => (
          <div key={r.playerId} style={{ padding: '9px 0', borderTop: '1px solid var(--border)' }}>
          {/* Name on one line, actions on the next.
              Sharing a single row does not survive a phone. At 390px, five
              controls beside a flex:1 name cell left the cell narrower than the
              words in it: "not entered" first broke mid-phrase, and once it was
              held together with nowrap it overflowed its box and printed on top
              of "mark paid". Two lines cost a few pixels of height and cannot
              collide at any width. */}
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13 }}>{r.username}</span>
            {r.isAdmin && <span style={{ fontSize: 10, color: 'var(--gold)', whiteSpace: 'nowrap' }}>admin</span>}
            {!r.joined && <span style={{ fontSize: 10, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>not entered</span>}
            {r.picksMade > 0 && (
              <span style={{ fontSize: 10, fontFamily: 'var(--font-mono)', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                {r.picksMade} pick{r.picksMade === 1 ? '' : 's'}
              </span>
            )}
          </div>
          {r.fullName && (
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 1 }}>{r.fullName}</div>
          )}
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap', marginTop: 4, marginLeft: -8 }}>
            <button className="nav-btn" disabled={busy}
              onClick={() => run(async () => { await setPaid(r.playerId, leagueId, !r.paid); reload() },
                                 `${r.username} marked ${r.paid ? 'unpaid' : 'paid'}`)}
              style={{ fontSize: 11, flexShrink: 0, color: r.paid ? 'var(--pine)' : 'var(--text-muted)' }}>
              {r.paid ? '✓ paid' : 'mark paid'}
            </button>
            <button className="nav-btn" disabled={busy}
              onClick={() => run(async () => { await setAdmin(r.playerId, !r.isAdmin); reload() },
                                 `${r.username} ${r.isAdmin ? 'is no longer an admin' : 'is now an admin'}`)}
              style={{ fontSize: 11, flexShrink: 0 }}>
              {r.isAdmin ? 'demote' : 'make admin'}
            </button>
            <button className="nav-btn" disabled={busy}
              onClick={() => setPinConfirm(pinConfirm === r.playerId ? null : r.playerId)}
              style={{ fontSize: 11, flexShrink: 0 }}>
              PIN
            </button>
            {!r.isAdmin && (
              <button className="nav-btn" disabled={busy}
                onClick={() => run(async () => { await markForDeletion(r.playerId); reload() },
                                   `${r.username} removed — undo below`)}
                style={{ fontSize: 11, flexShrink: 0, color: 'var(--red)' }}>
                remove
              </button>
            )}
            </div>
            {pinConfirm === r.playerId && (
              <div style={{
                marginTop: 8, padding: '10px 12px', borderRadius: 10,
                background: 'var(--card-hover)', border: '1px solid var(--border)',
              }}>
                <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '0 0 10px', lineHeight: 1.6 }}>
                  Give <b style={{ color: 'var(--text)' }}>{r.username}</b> a new PIN?
                  Their old one stops working straight away, and the new one is shown
                  here once only — pass it on before you close this.
                </p>
                <button className="btn btn-secondary" disabled={busy}
                  onClick={() => run(async () => {
                    const out = await resetPin(r.playerId)
                    if (!out?.pin) throw new Error('The PIN was changed but the new one did not come back. Reset again.')
                    setIssued({ ...out, playerId: r.playerId }); setPinConfirm(null)
                    return out
                  }, `${r.username}'s PIN was reset — the new PIN is in their row below`)}
                  style={{ fontSize: 13, padding: '10px 18px' }}>
                  Reset {r.username}&apos;s PIN
                </button>
              </div>
            )}
            {/* The new PIN, shown once, in the row it belongs to. It exists
                nowhere else: not in the database, not in the logs, not in
                Telegram. Closed before it is passed on, the only way forward
                is another reset. */}
            {issued?.playerId === r.playerId && (
              <div ref={issuedRef} style={{
                marginTop: 8, padding: '12px 14px', borderRadius: 10,
                background: 'var(--clay-bg)', border: '1px solid rgba(251,146,60,0.45)',
              }}>
                <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.08em',
                              color: 'var(--gold)' }}>
                  New PIN for {issued.username}
                </div>
                <div style={{
                  fontFamily: 'var(--font-mono)', fontSize: 34, letterSpacing: '.22em',
                  color: 'var(--gold)', textAlign: 'center', padding: '8px 0 4px',
                }}>
                  {issued.pin}
                </div>
                <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '8px 0 10px', lineHeight: 1.6 }}>
                  Send this to {issued.username} now — it is not saved anywhere and cannot
                  be looked up again. Tell them to change it from their own profile
                  afterwards, so you are not left knowing their PIN.
                </p>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="nav-btn" style={{ fontSize: 12 }}
                    onClick={() => navigator.clipboard?.writeText(issued.pin).catch(() => {})}>
                    Copy
                  </button>
                  <button className="nav-btn" style={{ fontSize: 12, color: 'var(--text-muted)' }}
                    onClick={() => setIssued(null)}>
                    Done
                  </button>
                </div>
              </div>
            )}
          </div>
  )

  const paidRows    = active.filter(r => r.paid)
  const unpaidRows  = active.filter(r => r.joined && !r.paid)
  const outsideRows = active.filter(r => !r.joined && !r.paid)

  return (
    <>
      <Card>
        <H>Players — {active.length}</H>
        <p style={{ fontSize: 11, color: 'var(--text-muted)', margin: '0 0 4px', lineHeight: 1.6 }}>
          Only paid players can make picks, and only paid entries count towards the
          pot. {unpaidRows.length > 0 && (
            <span style={{ color: 'var(--gold)' }}>
              {unpaidRows.length} {unpaidRows.length === 1 ? 'person has' : 'people have'} joined and {unpaidRows.length === 1 ? 'is' : 'are'} waiting on you.
            </span>
          )}
        </p>
        <Group title="Paid" rows={paidRows} empty="Nobody has paid yet." render={renderPlayer} />
        <Group title="Joined, not paid" tone="var(--gold)" rows={unpaidRows}
               empty="Nobody is waiting on you." render={renderPlayer} />
        <Group title="Not entered" rows={outsideRows} empty="Everyone has joined." render={renderPlayer} />
      </Card>


      {/* ── The undo window ─────────────────────────────────────────────────
          A marked player is already gone from the leaderboard and can no longer
          sign in, but nothing has been destroyed. Deleting for real is a second,
          separate action — and the database refuses to purge anyone who was not
          marked first, so a mis-click cannot reach it. */}
      {pending.length > 0 && (
        <Card>
          <H>Removed — waiting to be deleted</H>
          <p style={{ fontSize: 11, color: 'var(--text-muted)', margin: '0 0 12px', lineHeight: 1.6 }}>
            These are off the leaderboard and locked out of their accounts, but
            nothing is gone yet. Delete forever wipes their login, picks and chips
            and cannot be undone.
          </p>
          {pending.map(r => (
            <div key={r.playerId} style={{ padding: '9px 0', borderTop: '1px solid var(--border)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ flex: 1, fontSize: 13, minWidth: 0, color: 'var(--text-muted)' }}>
                  {r.username}
                  {r.picksMade > 0 && (
                    <span style={{ fontSize: 11, color: 'var(--gold)', display: 'block' }}>
                      has {r.picksMade} pick{r.picksMade === 1 ? '' : 's'} and {r.points} point{r.points === 1 ? '' : 's'}
                    </span>
                  )}
                </span>
                <button className="nav-btn" disabled={busy}
                  onClick={() => run(async () => { await cancelDeletion(r.playerId); setConfirming(null); reload() },
                                     `${r.username} restored`)}
                  style={{ fontSize: 11, flexShrink: 0, color: 'var(--pine)' }}>
                  undo
                </button>
                <button className="nav-btn" disabled={busy}
                  onClick={() => setConfirming(confirming === r.playerId ? null : r.playerId)}
                  style={{ fontSize: 11, flexShrink: 0, color: 'var(--red)' }}>
                  {confirming === r.playerId ? 'cancel' : 'delete forever'}
                </button>
              </div>
              {confirming === r.playerId && (
                <div style={{
                  marginTop: 8, padding: '10px 12px', borderRadius: 10,
                  background: 'rgba(244,63,94,.08)', border: '1px solid rgba(244,63,94,.3)',
                }}>
                  <p style={{ fontSize: 12, color: 'var(--text)', margin: '0 0 10px', lineHeight: 1.6 }}>
                    Delete <b>{r.username}</b> for good? Their login, profile,
                    {' '}{r.picksMade} pick{r.picksMade === 1 ? '' : 's'} and every chip go with it.
                  </p>
                  <button className="btn" disabled={busy}
                    onClick={() => run(async () => {
                      const res = await purgePlayer(r.playerId)
                      setConfirming(null); reload()
                      return res
                    }, `${r.username} deleted`)}
                    style={{ background: 'var(--red)', color: '#fff', fontSize: 13, padding: '10px 18px' }}>
                    Yes, delete {r.username}
                  </button>
                </div>
              )}
            </div>
          ))}
        </Card>
      )}

      <Card>
        <H>Still to pick{activeGw != null ? ` — GW${activeGw}` : ''} · paid players</H>
        {activeGw == null ? (
          <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: 0 }}>
            No open gameweek in this league.
          </p>
        ) : (
          <>
            <p style={{ fontSize: 11, color: 'var(--text-muted)', margin: '0 0 12px', lineHeight: 1.6 }}>
              {msToLock != null && msToLock > 0
                ? <>Picks close in <b style={{ color: 'var(--gold)' }}>{formatCountdown(msToLock)}</b>, when the first match of GW{activeGw} kicks off its lock.</>
                : <>GW{activeGw} has already started locking.</>}
            </p>
            {paidIds.size === 0 ? (
              <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: 0 }}>
                Nobody has paid yet, so there is nobody to chase for picks.
              </p>
            ) : owing.length === 0 ? (
              <p style={{ fontSize: 13, color: 'var(--pine)', margin: 0 }}>
                Every paid player has picked GW{activeGw}.
              </p>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr>
                      <Th align="left">Player</Th>
                      <Th>Picked</Th>
                      <Th>Left</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {owing.map(c => (
                      <tr key={c.player_id}>
                        <Td align="left">{c.username}</Td>
                        <Td mono>{c.picks_made}/{c.matches}</Td>
                        <Td mono tone="var(--gold)">{c.picks_left}</Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </Card>
    </>
  )
}

// ── Results ──────────────────────────────────────────────────────────────────

function ResultsTab({ leagueId, run, busy }) {
  const [matches, setMatches] = useState([])
  const [draft,   setDraft]   = useState({})
  const [gwDraft, setGwDraft] = useState({})
  const reload = useCallback(() => {
    getLeagueMatches(leagueId).then(setMatches).catch(() => {})
  }, [leagueId])
  useEffect(reload, [reload])

  const played = matches.filter(m => new Date(m.kickoff) < Date.now())
    .sort((a, b) => new Date(b.kickoff) - new Date(a.kickoff))
  const upcoming = matches.filter(m => new Date(m.kickoff) >= Date.now())
    .sort((a, b) => new Date(a.kickoff) - new Date(b.kickoff))
  const postponed = matches.filter(m => m.status === 'postponed')

  return (
    <>
    {/* ── Rearranged fixtures ──────────────────────────────────────────────
        The Premier League moves games between matchweeks, and the feed keeps
        the original matchday when it does. This is the lever for saying
        otherwise. It pins the match, so the next sync will not drag it back. */}
    <Card>
      <H>Move a fixture{postponed.length > 0 ? ` — ${postponed.length} postponed` : ''}</H>
      <p style={{ fontSize: 11, color: 'var(--text-muted)', margin: '0 0 12px', lineHeight: 1.6 }}>
        Use this when the league rearranges a game into another matchweek. Picks
        travel with the match; any joker or wildcard on it is dropped, because a
        chip belongs to a gameweek. The move sticks — the feed will not undo it.
      </p>
      {upcoming.length === 0 && postponed.length === 0 ? (
        <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: 0 }}>No fixtures left in this league.</p>
      ) : [...new Map([...postponed, ...upcoming].map(m => [m.id, m])).values()].slice(0, 30).map(m => (
        <div key={m.id} style={{ padding: '8px 0', borderTop: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ flex: 1, fontSize: 12, minWidth: 120 }}>
              <span style={{ color: 'var(--text-muted)', marginRight: 6 }}>GW{m.gameweek}</span>
              {m.home} v {m.away}
              {m.status === 'postponed' && (
                <span style={{ fontSize: 10, color: 'var(--red)', marginLeft: 6 }}>postponed</span>
              )}
            </span>
            <input className="input" placeholder="GW" inputMode="numeric"
              value={gwDraft[m.id] ?? ''} style={SCORE_BOX}
              onChange={e => setGwDraft(s => ({ ...s, [m.id]: e.target.value }))} />
            <button className="nav-btn" disabled={busy || !gwDraft[m.id]} style={{ fontSize: 11 }}
              onClick={() => run(async () => {
                const r = await moveMatch(m.id, gwDraft[m.id])
                setGwDraft(s => ({ ...s, [m.id]: '' })); reload()
                return r
              }, r => `${r.match} moved to GW${r.to_gameweek} (${r.league})`
                    + (r.chips_dropped ? ` — ${r.chips_dropped} chip${r.chips_dropped === 1 ? '' : 's'} returned` : ''))}>
              move
            </button>
            {m.gameweek_pinned && (
              <button className="nav-btn" disabled={busy} style={{ fontSize: 11, color: 'var(--gold)' }}
                onClick={() => run(async () => { await unpinMatch(m.id); reload() }, 'Handed back to the feed')}>
                pinned ✕
              </button>
            )}
          </div>
        </div>
      ))}
    </Card>

    <Card>
      <H>Correct a result</H>
      <p style={{ fontSize: 11, color: 'var(--text-muted)', margin: '0 0 12px' }}>
        A correction propagates on the next rescore — there is no gate to fight.
        Clearing both boxes puts the match back to unplayed.
      </p>
      <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
        <button className="btn btn-primary" disabled={busy} style={{ fontSize: 12 }}
          onClick={() => run(() => rescore(leagueId), n => `Rescored — ${n} predictions changed`)}>
          Rescore this league
        </button>
        <button className="nav-btn" disabled={busy}
          onClick={() => run(() => publishPicks(), n => `${n} pick sheet${n === 1 ? '' : 's'} posted`)}>
          Publish locked pick sheets
        </button>
      </div>

      {played.slice(0, 40).map(m => {
        const d = draft[m.id] ?? { h: m.home_score ?? '', a: m.away_score ?? '' }
        return (
          <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 0', borderTop: '1px solid var(--border)' }}>
            <span style={{ flex: 1, fontSize: 12 }}>
              <span style={{ color: 'var(--text-muted)', marginRight: 6 }}>GW{m.gameweek}</span>
              {m.home} v {m.away}
            </span>
            <input className="input" value={d.h} inputMode="numeric" style={SCORE_BOX}
              onChange={e => setDraft(s => ({ ...s, [m.id]: { ...d, h: e.target.value } }))} />
            <input className="input" value={d.a} inputMode="numeric" style={SCORE_BOX}
              onChange={e => setDraft(s => ({ ...s, [m.id]: { ...d, a: e.target.value } }))} />
            <button className="nav-btn" disabled={busy} style={{ fontSize: 11 }}
              onClick={() => run(async () => { await correctScore(m.id, d.h, d.a); reload() }, 'Result saved')}>
              save
            </button>
          </div>
        )
      })}
    </Card>
    </>
  )
}

const SCORE_BOX = { width: 44, textAlign: 'center', padding: '6px 0', fontFamily: 'var(--font-mono)' }

// ── League ───────────────────────────────────────────────────────────────────

function LeagueTab({ league, run, busy }) {
  const [fee, setFee] = useState('')
  useEffect(() => { setFee(String(league?.entry_fee ?? '')) }, [league?.id, league?.entry_fee])
  if (!league) return null

  return (
    <Card>
      <H>{leagueTitle(league.sequence, league.name)}</H>
      <Row label="Matchweeks" value={`${league.first_gw} – ${league.last_gw}`} />
      <Row label="Window" value={
        league.starts_at
          ? `${new Date(league.starts_at).toLocaleDateString('en-GB')} → ${new Date(league.ends_at).toLocaleDateString('en-GB')}`
          : 'set by the fixture sync'} />
      <Row label="Status" value={STATUS_LABEL[league.status] ?? league.status} />

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 14 }}>
        <span style={{ fontSize: 13, flex: 1 }}>Entry fee (₹)</span>
        <input className="input" value={fee} inputMode="numeric" style={{ width: 90, textAlign: 'right' }}
          onChange={e => setFee(e.target.value)} />
        <button className="nav-btn" disabled={busy} style={{ fontSize: 11 }}
          onClick={() => run(() => setEntryFee(league.id, fee), 'Entry fee saved')}>save</button>
      </div>

      <div style={{ display: 'flex', gap: 6, marginTop: 14, flexWrap: 'wrap' }}>
        {['upcoming', 'open', 'active', 'complete'].map(s => (
          <button key={s} className="nav-btn" disabled={busy || league.status === s} style={{ fontSize: 11 }}
            onClick={() => run(() => setLeagueStatus(league.id, s), `Status set to ${STATUS_LABEL[s]}`)}>
            {STATUS_LABEL[s]}
          </button>
        ))}
      </div>
      <p style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 10, marginBottom: 0 }}>
        The sync moves a league to <b>active</b> once its first match kicks off, and to
        <b> complete</b> when every fixture has finished. Set it by hand only to override that.
      </p>
    </Card>
  )
}

// ── Payouts ──────────────────────────────────────────────────────────────────

function PayoutsTab({ leagueId }) {
  const [rows, setRows] = useState([])
  const [err,  setErr]  = useState('')
  useEffect(() => { getPayouts(leagueId).then(setRows).catch(e => setErr(e.message)) }, [leagueId])

  return (
    <Card>
      <H>Payouts</H>
      <p style={{ fontSize: 11, color: 'var(--text-muted)', margin: '0 0 12px' }}>
        Paid entries only. Tied places pool the prizes they occupy and split them
        equally. Amounts floor to whole rupees; whatever rounding leaves behind shows
        on the last row rather than quietly disappearing.
      </p>
      {err && <p style={{ fontSize: 12, color: 'var(--red)' }}>{err}</p>}
      {rows.map((r, i) => (
        <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '7px 0', borderTop: '1px solid var(--border)' }}>
          <span style={{ fontSize: 13, color: r.username?.startsWith('(') ? 'var(--text-muted)' : 'var(--text)' }}>
            {r.rank != null && <span style={{ color: 'var(--text-muted)', marginRight: 8, fontFamily: 'var(--font-mono)' }}>{r.rank}</span>}
            {r.username}
          </span>
          <span style={{ display: 'flex', gap: 12, alignItems: 'baseline' }}>
            {r.points != null && <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{r.points} pts</span>}
            {r.share_pc != null && <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{Number(r.share_pc)}%</span>}
            <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--gold)', fontSize: 15 }}>
              ₹{Number(r.payout).toLocaleString('en-IN')}
            </span>
          </span>
        </div>
      ))}
    </Card>
  )
}

// ── bits ─────────────────────────────────────────────────────────────────────

function Shell({ children, nav }) {
  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingBottom: 88 }}>
      <div style={{ width: '100%', maxWidth: 620, margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24 }}>
          <BaawaHeader page="admin" />
          <button className="nav-btn" onClick={() => nav('/dashboard')}>← Dashboard</button>
        </div>
        {children}
      </div>
    </div>
  )
}
function Card({ children }) {
  return <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: '16px 18px', marginBottom: 12 }}>{children}</div>
}
function H({ children }) {
  return <h2 style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--accent)', margin: '0 0 10px' }}>{children}</h2>
}
function Row({ label, value }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '5px 0' }}>
      <span style={{ color: 'var(--text-muted)' }}>{label}</span><span>{value}</span>
    </div>
  )
}
function Banner({ tone, children }) {
  return (
    <p style={{
      fontSize: 12, marginBottom: 12, padding: '8px 12px', borderRadius: 8,
      background: tone === 'ok' ? 'rgba(34,197,94,0.1)' : 'rgba(244,63,94,0.1)',
      color: tone === 'ok' ? 'var(--pine)' : 'var(--red)',
    }}>{children}</p>
  )
}

function Th({ children, align = 'right' }) {
  return (
    <th style={{
      textAlign: align, fontSize: 10, textTransform: 'uppercase', letterSpacing: '.07em',
      color: 'var(--text-muted)', fontWeight: 500, padding: '0 0 7px',
      borderBottom: '1px solid var(--border)', whiteSpace: 'nowrap',
    }}>{children}</th>
  )
}

function Td({ children, align = 'right', mono, tone }) {
  return (
    <td style={{
      textAlign: align, padding: '7px 0', borderBottom: '1px solid var(--border)',
      fontFamily: mono ? 'var(--font-mono)' : undefined,
      color: tone, whiteSpace: 'nowrap',
    }}>{children}</td>
  )
}

/** One titled section of the Players card, with a count and an empty line. */
function Group({ title, rows, empty, render, tone }) {
  return (
    <div style={{ marginTop: 14 }}>
      <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.08em',
                    color: tone ?? 'var(--text-muted)', padding: '6px 0' }}>
        {title} · {rows.length}
      </div>
      {rows.length === 0
        ? <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '0 0 6px' }}>{empty}</p>
        : rows.map(render)}
    </div>
  )
}
