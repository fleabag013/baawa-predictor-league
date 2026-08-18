import { useState, useEffect, useRef, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import BaawaHeader from '../components/BaawaHeader'
import { formatTimeIST } from '../utils/time'
import TeamCrest from '../components/TeamCrest'
import {
  getRecent, getOlderThan, getNewerThan, sendMessage, sendReaction, subscribe,
  REACTIONS, MAX_LEN, PAGE_SIZE,
} from '../services/sideline'

/**
 * The Sideline — one continuous feed for the whole group, all season.
 *
 * Same campfire look as the World Cup page: clay bubbles for you, forest for
 * everyone else, quick reactions above the input, the background image behind.
 * Two things are different underneath.
 *
 *  * Pagination is real. The old page held the entire chat in one document and
 *    sliced it client-side, so "load earlier" re-downloaded everything.
 *  * Pick sheets render as structured cards rather than a 2000-character text
 *    blob, which is what would have started silently failing at ~90 players.
 */

const CLAY_BUBBLE   = 'rgba(196, 122, 58, 0.85)'
const FOREST_BUBBLE = 'rgba(42, 58, 46, 0.8)'
const RATE_LIMIT_MS = 3000

export default function Sidelines() {
  const nav = useNavigate()
  const { user, profile } = useAuth()

  const [messages, setMessages] = useState([])
  const [loading,  setLoading]  = useState(true)
  const [hasMore,  setHasMore]  = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [text,     setText]     = useState('')
  const [sending,  setSending]  = useState(false)
  const [canSend,  setCanSend]  = useState(true)
  const [error,    setError]    = useState('')

  const bottomRef   = useRef(null)
  const cooldownRef = useRef(null)
  const keepScroll  = useRef(false)
  const newestRef   = useRef(0)

  // Pull anything we don't already hold. Doubles as gap recovery — if the socket
  // dropped, this catches every message missed while it was down.
  const catchUp = useCallback(async () => {
    try {
      if (!newestRef.current) {
        const recent = await getRecent()
        setMessages(recent)
        newestRef.current = recent.at(-1)?.id ?? 0
        setHasMore(recent.length >= PAGE_SIZE)
      } else {
        const fresh = await getNewerThan(newestRef.current)
        if (fresh.length) {
          newestRef.current = fresh.at(-1).id
          setMessages(prev => {
            const seen = new Set(prev.map(m => m.id))
            return [...prev, ...fresh.filter(m => !seen.has(m.id))]
          })
        }
      }
    } catch (err) {
      console.warn('[sideline] fetch failed:', err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { catchUp() }, [catchUp])
  useEffect(() => subscribe(catchUp), [catchUp])
  // A tab left in the background misses socket events; re-check on focus.
  useEffect(() => {
    window.addEventListener('focus', catchUp)
    return () => window.removeEventListener('focus', catchUp)
  }, [catchUp])

  useEffect(() => {
    if (keepScroll.current) { keepScroll.current = false; return }
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  useEffect(() => () => clearTimeout(cooldownRef.current), [])

  async function loadOlder() {
    if (!messages.length) return
    keepScroll.current = true
    setLoadingMore(true)
    try {
      const older = await getOlderThan(messages[0].id)
      setHasMore(older.length >= PAGE_SIZE)
      setMessages(prev => [...older, ...prev])
    } catch (err) {
      setError(err.message)
    } finally {
      setLoadingMore(false)
    }
  }

  function startCooldown() {
    setCanSend(false)
    clearTimeout(cooldownRef.current)
    cooldownRef.current = setTimeout(() => setCanSend(true), RATE_LIMIT_MS)
  }

  async function post(fn) {
    setSending(true); setError('')
    try { await fn() ; await catchUp() }
    catch (err) { setError(err.message) }
    finally { setSending(false) }
  }

  async function handleSend(e) {
    e.preventDefault()
    const t = text.trim()
    if (!t || !canSend || sending) return
    startCooldown(); setText('')
    await post(() => sendMessage(user.id, t))
  }

  async function handleReaction(emoji) {
    if (!canSend || sending) return
    startCooldown()
    await post(() => sendReaction(user.id, emoji))
  }

  return (
    <div className="fade-in" style={{
      position: 'fixed', inset: 0, zIndex: 1,
      display: 'flex', flexDirection: 'column', backgroundColor: 'var(--bg)',
    }}>
      <div className="sidelines-image" aria-hidden="true" />

      <div style={{
        position: 'relative', zIndex: 1,
        display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between',
        padding: '16px 16px 12px',
        paddingTop: 'max(16px, calc(env(safe-area-inset-top) + 12px))', flexShrink: 0,
      }}>
        <BaawaHeader page="sidelines" />
        <button className="nav-btn" onClick={() => nav('/dashboard')}>← Dashboard</button>
      </div>

      <div style={{
        position: 'relative', zIndex: 1, flex: 1, overflowY: 'auto',
        padding: '4px 16px', display: 'flex', flexDirection: 'column', gap: 14,
      }}>
        {loading && (
          <div style={{ display: 'flex', justifyContent: 'center', marginTop: 40 }}>
            <span className="spinner" />
          </div>
        )}

        {!loading && hasMore && messages.length > 0 && (
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 4 }}>
            <button type="button" className="nav-btn" onClick={loadOlder} disabled={loadingMore}
              style={{ fontSize: 12, padding: '4px 14px', opacity: loadingMore ? 0.6 : 1 }}>
              {loadingMore ? 'Loading…' : '↑ Load earlier messages'}
            </button>
          </div>
        )}

        {!loading && messages.length === 0 && (
          <p style={{ textAlign: 'center', color: 'var(--bone)', opacity: 0.5, fontSize: 13, marginTop: 40 }}>
            Nothing here yet — say something. 👋
          </p>
        )}

        {messages.map(m => (
          <Message key={m.id} msg={m} isOwn={m.author_id === user?.id} />
        ))}
        <div ref={bottomRef} />
      </div>

      <div style={{
        position: 'relative', zIndex: 1, flexShrink: 0,
        padding: '10px 12px calc(10px + env(safe-area-inset-bottom))',
      }}>
        <div className="input" style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
          {REACTIONS.map(r => (
            <button key={r} type="button" onClick={() => handleReaction(r)}
              disabled={!canSend || sending}
              style={{
                flex: 1, background: 'transparent', border: 'none', borderRadius: 10,
                fontSize: 20, padding: '6px 0',
                cursor: (!canSend || sending) ? 'not-allowed' : 'pointer',
                opacity: (!canSend || sending) ? 0.4 : 1, transition: 'opacity .15s',
              }}>{r}</button>
          ))}
        </div>

        {error && (
          <p style={{ color: 'var(--red)', fontSize: 11, textAlign: 'center', marginBottom: 6 }}>{error}</p>
        )}

        <form onSubmit={handleSend} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input type="text" className="input" value={text} maxLength={MAX_LEN}
            onChange={e => setText(e.target.value.slice(0, MAX_LEN))}
            placeholder="Say something…"
            style={{ flex: 1, padding: '11px 16px', fontSize: 14 }} />
          <button type="submit" disabled={!canSend || sending || !text.trim()}
            style={{
              background: '#C47A3A', border: 'none', borderRadius: '50%',
              width: 44, height: 44, flexShrink: 0, display: 'flex',
              alignItems: 'center', justifyContent: 'center',
              cursor: (!canSend || sending || !text.trim()) ? 'not-allowed' : 'pointer',
              opacity: (!canSend || sending || !text.trim()) ? 0.45 : 1,
            }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--bg)"
                 strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" />
            </svg>
          </button>
        </form>
      </div>

      <style>{`
        .sidelines-image {
          position: absolute; inset: 0; z-index: 0;
          background-image: url('/sidelines-bg.jpg');
          background-size: contain; background-position: center; background-repeat: no-repeat;
          filter: brightness(0.5);
          mask-image: radial-gradient(ellipse 80% 84% at center, black 62%, transparent 96%);
          -webkit-mask-image: radial-gradient(ellipse 80% 84% at center, black 62%, transparent 96%);
        }
      `}</style>
    </div>
  )
}

// ── one message ──────────────────────────────────────────────────────────────

function Message({ msg, isOwn }) {
  if (msg.deleted_at) return null
  if (msg.kind === 'picks') return <PickSheet payload={msg.payload} at={msg.created_at} />
  if (msg.kind !== 'chat' && msg.kind !== 'reaction') return <SystemNote msg={msg} />

  const isReaction = msg.kind === 'reaction'
  return (
    <div style={{ display: 'flex', justifyContent: isOwn ? 'flex-end' : 'flex-start' }}>
      <div style={{ maxWidth: '78%', display: 'flex', flexDirection: 'column', alignItems: isOwn ? 'flex-end' : 'flex-start' }}>
        {/* The mockup put the crest where an avatar would go, but this feed is
            chat bubbles with no avatar column — so it sits inline with the name
            instead, on whichever side the bubble is on. */}
        <span style={{
          display: 'flex', alignItems: 'center', gap: 5,
          flexDirection: isOwn ? 'row-reverse' : 'row',
          // --bg, not --bone, was the original here: the page background colour,
          // used as a text colour, over the page background. Dark on dark in the
          // Mountain theme and cream on cream in the light one — the shadow was
          // the only reason anything showed at all. The shadow stays, because
          // there is a photograph behind this feed, but the colour has to be a
          // foreground one.
          fontSize: 11, color: 'var(--bone)', fontWeight: 600, opacity: 0.9,
          textShadow: '0 1px 3px rgba(0,0,0,0.8)', marginBottom: 3, padding: '0 4px',
        }}>
          {msg.author_club && (
            <TeamCrest src={msg.author_crest} alt={msg.author_club} size={14} />
          )}
          <span>{msg.author_name ?? 'someone'}</span>
        </span>
        <div style={{
          background: isOwn ? CLAY_BUBBLE : FOREST_BUBBLE,
          color: isOwn ? 'var(--bg)' : 'var(--bone)',
          borderRadius: 16,
          borderBottomRightRadius: isOwn ? 4 : 16,
          borderBottomLeftRadius:  isOwn ? 16 : 4,
          padding: isReaction ? '8px 16px' : '9px 14px',
          fontSize: isReaction ? 28 : 14, lineHeight: isReaction ? 1.2 : 1.45,
          wordBreak: 'break-word', whiteSpace: 'pre-wrap',
        }}>{msg.reaction || msg.body}</div>
        <span style={{ fontSize: 10, color: 'var(--bone)', opacity: 0.4, textShadow: '0 1px 3px rgba(0,0,0,0.8)', marginTop: 3, padding: '0 4px' }}>
          {formatTimeIST(msg.created_at)}
        </span>
      </div>
    </div>
  )
}

/**
 * A locked match's picks, posted automatically the moment it froze.
 * Everyone who paid appears — including anyone who didn't pick, shown as a dash.
 * Seeing who skipped is half the point of the sheet.
 */
function PickSheet({ payload, at }) {
  const picks = payload?.picks ?? []
  return (
    <div style={{
      alignSelf: 'center', width: '100%', maxWidth: 420,
      background: 'rgba(20,28,43,0.92)', border: '1px solid var(--border)',
      borderRadius: 14, padding: '14px 16px',
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 10 }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
          🔒 {payload?.home} vs {payload?.away}
        </span>
        <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>GW {payload?.gameweek}</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        {picks.map(p => (
          <div key={p.username} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
            <span style={{ color: p.home == null ? 'var(--text-muted)' : 'var(--text)' }}>{p.username}</span>
            <span style={{ fontFamily: 'var(--font-mono)', color: p.home == null ? 'var(--text-muted)' : 'var(--accent)' }}>
              {p.home == null ? '—' : `${p.home}–${p.away}`}
              {p.chip === 'joker'    && ' ⚡'}
              {p.chip === 'wildcard' && ' 🛡'}
            </span>
          </div>
        ))}
      </div>
      <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 10, textAlign: 'right' }}>
        {formatTimeIST(at)}
      </div>
    </div>
  )
}

function SystemNote({ msg }) {
  return (
    <div style={{ alignSelf: 'center', fontSize: 12, color: 'var(--bone)', opacity: 0.7, textAlign: 'center' }}>
      {msg.body}
    </div>
  )
}
