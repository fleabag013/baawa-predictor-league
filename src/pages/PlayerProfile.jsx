import { useState, useEffect } from 'react'
import { useParams, useNavigate, Link } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import BaawaHeader from '../components/BaawaHeader'
import { supabase } from '../lib/supabase'
import { getPlayerHistory, getClubs } from '../services/predictions'
import { changePin, updateClub } from '../services/auth'
import TeamCrest from '../components/TeamCrest'
import PinInput from '../components/PinInput'
import PastPicks from '../components/PastPicks'
import ClubBackdrop from '../components/ClubBackdrop'
import { leagueTitle } from '../utils/league'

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

  // Changing your own PIN. Separate from the admin reset in every way: this one
  // goes through supabase.auth.updateUser() because you are authenticated as
  // yourself, so no service role and no endpoint are involved. It matters that
  // this exists — without it an admin-issued PIN stays known to the admin
  // forever, which turns a helpful reset into a standing key to the account.
  // The club badge. Cosmetic, changeable whenever — the group is a better
  // deterrent against glory-hunting than a lock would be.
  const [clubs,     setClubs]     = useState([])
  const [clubDraft, setClubDraft] = useState('')
  const [clubBusy,  setClubBusy]  = useState(false)
  const [clubMsg,   setClubMsg]   = useState(null)
  useEffect(() => {
    let active = true
    getClubs().then(c => { if (active) setClubs(c) })
      .catch(err => console.warn('[profile] club list unavailable:', err.message))
    return () => { active = false }
  }, [])

  const [pinOpen,    setPinOpen]    = useState(false)
  const [newPin,     setNewPin]     = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [pinBusy,    setPinBusy]    = useState(false)
  const [pinMsg,     setPinMsg]     = useState(null)

  async function saveClub(e) {
    e.preventDefault()
    setClubBusy(true); setClubMsg(null)
    try {
      await updateClub(user.id, clubDraft)
      setClubMsg({ bad: false, text: 'Saved.' })
      setPlayer(p => ({
        ...p,
        club: clubDraft || null,
        club_crest: clubs.find(c => c.name === clubDraft)?.crest ?? null,
      }))
    } catch (err) {
      setClubMsg({ bad: true, text: err.message })
    } finally { setClubBusy(false) }
  }

  async function submitPin(e) {
    e.preventDefault()
    setPinMsg(null)
    if (newPin.length < 6) return setPinMsg({ bad: true, text: 'Enter all 6 digits.' })
    if (newPin !== confirmPin) {
      setConfirmPin('')
      return setPinMsg({ bad: true, text: 'The two PINs do not match.' })
    }
    setPinBusy(true)
    try {
      await changePin({ newPin })
      setPinMsg({ bad: false, text: 'PIN changed. Use the new one next time you sign in.' })
      setNewPin(''); setConfirmPin(''); setPinOpen(false)
    } catch (err) {
      setPinMsg({ bad: true, text: err.message })
    } finally { setPinBusy(false) }
  }

  const [player,  setPlayer]  = useState(null)
  const [history, setHistory] = useState([])
  const [loading, setLoading] = useState(true)
  // A load that FAILED and a player who does not exist used to render the same
  // way: an empty page saying "Unknown player". They are not the same thing,
  // and the difference is the whole reason this page looked broken after a tab
  // had been left open.
  const [loadError, setLoadError] = useState(null)
  const [reloads,   setReloads]   = useState(0)

  useEffect(() => {
    let active = true
    setLoadError(null)
    ;(async () => {
      try {
        const { data } = await supabase
          .from('player_profiles')
          .select('id, username, full_name, tagline, created_at, club, club_crest')
          .eq('id', playerId).maybeSingle()
        const h = await getPlayerHistory(playerId)
        if (!active) return
        setPlayer(data); setHistory(h)
      } catch (e) {
        console.warn('[profile]', e.message)
        if (active) setLoadError(e.message || 'Could not load this profile.')
      } finally { if (active) setLoading(false) }
    })()
    return () => { active = false }
  }, [playerId, reloads])

  if (loading) return (
    <div className="page fade-in" style={{ alignItems: 'center', justifyContent: 'center' }}>
      <span className="spinner" />
    </div>
  )

  if (loadError) return (
    <div className="page fade-in" style={{ alignItems: 'center', justifyContent: 'center', gap: 14, padding: 40 }}>
      <div style={{ fontSize: 30 }}>📡</div>
      <div style={{ fontSize: 15, fontWeight: 600 }}>Could not load this profile</div>
      <div style={{ fontSize: 12.5, color: 'var(--text-muted)', textAlign: 'center', maxWidth: 300, lineHeight: 1.6 }}>
        {loadError}
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn btn-primary" style={{ fontSize: 14 }}
          onClick={() => { setLoading(true); setReloads(n => n + 1) }}>Try again</button>
        <button className="nav-btn" style={{ fontSize: 12 }} onClick={() => nav('/dashboard')}>
          ← Dashboard
        </button>
      </div>
    </div>
  )

  const isMe    = playerId === user?.id
  const wins    = history.filter(h => h.rank === 1).length
  const podiums = history.filter(h => h.rank <= 3).length
  const best    = history.length ? Math.min(...history.map(h => h.rank)) : null
  const total   = history.reduce((s, h) => s + h.points, 0)

  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingBottom: 88 }}>
      <div style={{ width: '100%', maxWidth: 560, margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24 }}>
          <BaawaHeader page="profile" />
          <button className="nav-btn" onClick={() => nav(-1)}>← Back</button>
        </div>

        <div style={{
          position: 'relative', overflow: 'hidden',
          background: 'var(--card)', border: '1px solid var(--border)',
          borderRadius: 12, padding: '18px 20px', marginBottom: 12,
        }}>
          {/* The ground of whoever's profile this is — not the viewer's club. */}
          <ClubBackdrop
            url={clubs.find(c => c.name === player?.club)?.backdrop}
            credit={clubs.find(c => c.name === player?.club)?.backdrop_credit}
            radius={12} />
          <div style={{ position: 'relative', zIndex: 2 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {player?.club && (
              <TeamCrest src={player.club_crest} alt={player.club} size={44} />
            )}
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 22, fontWeight: 600 }}>
                {player?.username ?? 'Unknown player'}
                {isMe && <span style={{ fontSize: 11, color: 'var(--accent)', marginLeft: 8 }}>you</span>}
              </div>
              {player?.club && (
                <div style={{ fontSize: 11.5, color: 'var(--bone)', marginTop: 3 }}>{player.club}</div>
              )}
            </div>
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
        </div>

        {isMe && (
          <form onSubmit={saveClub} style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: '18px 20px', marginBottom: 12 }}>
            <div style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '.08em', color: 'var(--accent)', marginBottom: 10 }}>
              Your club
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <TeamCrest
                src={clubs.find(c => c.name === (clubDraft || player?.club))?.crest}
                alt={clubDraft || player?.club || '—'} size={34} />
              <select className="input" style={{ flex: 1, minWidth: 150 }}
                value={clubDraft || player?.club || ''}
                onChange={e => { setClubDraft(e.target.value); setClubMsg(null) }}>
                <option value="">No club</option>
                {clubs.map(c => <option key={c.name} value={c.name}>{c.name}</option>)}
              </select>
              <button className="nav-btn" type="submit" disabled={clubBusy} style={{ fontSize: 12 }}>
                {clubBusy ? 'Saving…' : 'Save'}
              </button>
            </div>
            {clubMsg && (
              <p style={{ fontSize: 12, marginTop: 10, marginBottom: 0, color: clubMsg.bad ? 'var(--red)' : 'var(--pine)' }}>
                {clubMsg.text}
              </p>
            )}
            <p style={{ fontSize: 11, color: 'var(--text-muted)', margin: '10px 0 0', lineHeight: 1.6 }}>
              Shown on your profile, the leaderboard and the Sideline. Change it whenever you like.
            </p>
          </form>
        )}

        {isMe && (
          <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: '18px 20px', marginBottom: 12 }}>
            {!pinOpen ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ flex: 1, fontSize: 13, color: 'var(--text-muted)' }}>
                  Your PIN is how you sign in. Change it if an admin reset it for you.
                </span>
                <button className="nav-btn" style={{ fontSize: 12, flexShrink: 0 }}
                  onClick={() => { setPinMsg(null); setPinOpen(true) }}>
                  Change PIN
                </button>
              </div>
            ) : (
              <form onSubmit={submitPin}>
                <div style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '.08em', color: 'var(--accent)', marginBottom: 12 }}>
                  New PIN
                </div>
                <PinInput value={newPin} onChange={setNewPin} />
                <div style={{ fontSize: 12, color: 'var(--text-muted)', margin: '14px 0 8px' }}>Type it again</div>
                <PinInput value={confirmPin} onChange={setConfirmPin} />
                <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
                  <button className="btn btn-primary" type="submit" disabled={pinBusy} style={{ fontSize: 14 }}>
                    {pinBusy ? 'Saving…' : 'Save new PIN'}
                  </button>
                  <button className="nav-btn" type="button" style={{ fontSize: 12 }}
                    onClick={() => { setPinOpen(false); setNewPin(''); setConfirmPin(''); setPinMsg(null) }}>
                    Cancel
                  </button>
                </div>
              </form>
            )}
            {pinMsg && (
              <p style={{ fontSize: 12, marginTop: 12, marginBottom: 0, color: pinMsg.bad ? 'var(--red)' : 'var(--pine)' }}>
                {pinMsg.text}
              </p>
            )}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: 12 }}>
          <Stat label="Leagues" value={history.length} />
          <Stat label="Wins" value={wins} accent="var(--gold)" />
          <Stat label="Podiums" value={podiums} />
          <Stat label="Best" value={best ? `#${best}` : '–'} />
        </div>

        <PastPicks playerId={playerId} isMe={isMe} username={player?.username} />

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
                  <span style={{ flex: 1, fontSize: 14 }}>{leagueTitle(h.sequence, h.league_name)}</span>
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
