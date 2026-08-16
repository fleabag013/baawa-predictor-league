import { useState, useRef, useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { greeting, answer } from '../utils/faqEngine'

/**
 * The assistant. Rendered globally in App.jsx, so it is on every page —
 * except the Sideline, which is a full-height chat and does not want a second
 * chat bubble floating over it.
 */
const CLAY = '#C47A3A'
const MAX_HISTORY = 20

export default function FAQBot() {
  const location = useLocation()
  const [open, setOpen] = useState(false)
  const [msgs, setMsgs] = useState([])
  const [text, setText] = useState('')
  const endRef = useRef(null)

  useEffect(() => {
    if (open && msgs.length === 0) {
      const g = greeting()
      setMsgs([{ from: 'bot', text: g.text, chips: g.chips }])
    }
  }, [open, msgs.length])

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [msgs, open])

  if (location.pathname.startsWith('/sidelines')) return null

  function ask(q) {
    const a = answer(q)
    setMsgs(prev => [...prev, { from: 'me', text: q }, { from: 'bot', text: a.text, chips: a.chips }]
      .slice(-MAX_HISTORY))
    setText('')
  }

  function submit(e) {
    e.preventDefault()
    const q = text.trim()
    if (q) ask(q)
  }

  return (
    <>
      {open && (
        <div style={{
          position: 'fixed', bottom: 80, right: 16, zIndex: 901,
          width: 'min(320px, calc(100vw - 32px))', height: 420,
          background: 'var(--card)', border: '1px solid var(--border)',
          borderRadius: 16, display: 'flex', flexDirection: 'column',
          boxShadow: '0 18px 48px rgba(0,0,0,.55)', animation: 'botSlideUp .22s ease-out',
          overflow: 'hidden',
        }}>
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            padding: '12px 14px', borderBottom: '1px solid var(--border)', flexShrink: 0,
          }}>
            <span style={{ fontFamily: "'Instrument Serif', serif", fontStyle: 'italic', fontSize: 16 }}>
              baawa. <span style={{ fontStyle: 'normal', fontSize: 11, color: 'var(--text-muted)', letterSpacing: '.1em' }}>assistant</span>
            </span>
            <button onClick={() => setOpen(false)} aria-label="Close"
              style={{ background: 'none', border: 'none', color: 'var(--text-muted)', fontSize: 18, cursor: 'pointer' }}>×</button>
          </div>

          <div style={{ flex: 1, overflowY: 'auto', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            {msgs.map((m, i) => (
              <div key={i}>
                <div style={{
                  alignSelf: m.from === 'me' ? 'flex-end' : 'flex-start',
                  marginLeft: m.from === 'me' ? 'auto' : 0, maxWidth: '88%',
                  background: m.from === 'me' ? 'var(--clay-bg)' : 'var(--card-hover)',
                  color: m.from === 'me' ? 'var(--accent)' : 'var(--text)',
                  borderRadius: 12, padding: '9px 12px', fontSize: 13, lineHeight: 1.5,
                  whiteSpace: 'pre-wrap',
                }}>{m.text}</div>
                {/* chips only on the newest message, so old ones don't stack up */}
                {m.chips && i === msgs.length - 1 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                    {m.chips.map(c => (
                      <button key={c} onClick={() => ask(c)} style={{
                        fontSize: 11, padding: '5px 10px', borderRadius: 20, cursor: 'pointer',
                        background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-muted)',
                      }}>{c}</button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            <div ref={endRef} />
          </div>

          <form onSubmit={submit} style={{ display: 'flex', gap: 6, padding: 10, borderTop: '1px solid var(--border)', flexShrink: 0 }}>
            <input className="input" value={text} onChange={e => setText(e.target.value)}
              placeholder="Ask a question…" style={{ flex: 1, fontSize: 13, padding: '8px 12px' }} />
            <button type="submit" disabled={!text.trim()}
              style={{
                background: 'none', border: 'none', color: CLAY, fontSize: 18,
                cursor: text.trim() ? 'pointer' : 'default', opacity: text.trim() ? 1 : 0.4, padding: '0 6px',
              }}>➤</button>
          </form>
        </div>
      )}

      <button onClick={() => setOpen(o => !o)} aria-label="Ask a question"
        style={{
          position: 'fixed', bottom: 24, right: 16, zIndex: 900,
          width: 48, height: 48, borderRadius: '50%', border: 'none', background: CLAY,
          color: 'var(--bg)', fontFamily: "'Instrument Serif', serif", fontStyle: 'italic',
          fontSize: 22, cursor: 'pointer', boxShadow: '0 6px 18px rgba(0,0,0,.4)',
          transition: 'transform .15s, box-shadow .15s',
        }}
        onMouseEnter={e => { e.currentTarget.style.transform = 'scale(1.08)' }}
        onMouseLeave={e => { e.currentTarget.style.transform = 'scale(1)' }}>
        {open ? '×' : '?'}
      </button>

      <style>{`@keyframes botSlideUp { from { opacity:0; transform: translateY(12px) } to { opacity:1; transform:none } }`}</style>
    </>
  )
}
