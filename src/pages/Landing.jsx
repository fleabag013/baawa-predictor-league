import { useEffect, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import BaawaLogo from '../components/BaawaLogo'
import MountainRidge from '../components/MountainRidge'

/**
 * Public front door. Anyone already signed in goes straight to the dashboard.
 *
 * ── What changed, and why ───────────────────────────────────────────────────
 *
 * 1. THE SIGN-IN LINK WAS LEFT-ALIGNED. It used `.nav-btn`, which is
 *    `display:inline-flex; width:auto` — built for the header. Dropped into a
 *    column flex container it gets stretched to full width by the default
 *    `align-items: stretch`, and then lays its own text out from the start
 *    edge. `textAlign:center` does nothing to a flex item's contents, so the
 *    text sat hard left under a centred button. `.btn.btn-ghost` is the
 *    component that was wanted: centred, 13px, muted.
 *
 * 2. THE GAP UNDER THE SCORES WAS NOT A MARGIN. MountainRidge's viewBox is
 *    640x160, and it was being rendered at height=160 inside a 340px column.
 *    preserveAspectRatio="meet" scales to fit and bottom-aligns, so ~65px of
 *    the box was empty sky. Passing height={null} with height:'auto' lets the
 *    artwork keep its own ratio and the gap disappears.
 *
 * 3. THE RIDGE STOPPED AT THE COLUMN. Confined to 380px it read as a floating
 *    rectangle with two hard vertical cuts rather than a horizon. It is now
 *    absolutely positioned across the full width of the viewport, behind the
 *    content.
 *
 * 4. EMOJI. The scoring row mixed two grammars ("Outcome · 3" alongside "⚡ ×2")
 *    and leaned on emoji that render at full colour next to 11px type and tell
 *    a first-time visitor nothing. It is now one legend with one grammar, and
 *    the chips carry the same colours they have everywhere else in the app:
 *    ember for the joker, pine for the wildcard.
 */

const LEGEND = [
  { label: 'Correct outcome', value: '3',     tone: 'var(--frost)' },
  { label: 'Exact score',     value: '5',     tone: 'var(--frost)' },
  { label: 'Joker',           value: '×2',    tone: 'var(--ember)' },
  { label: 'Wildcard',        value: 'min 2', tone: 'var(--pine)'  },
]

export default function Landing() {
  const { session, loading } = useAuth()
  const [show, setShow] = useState(false)
  useEffect(() => { const t = setTimeout(() => setShow(true), 60); return () => clearTimeout(t) }, [])

  if (loading) return <div className="page" />
  if (session) return <Navigate to="/dashboard" replace />

  return (
    <div
      className="page fade-in"
      style={{
        alignItems: 'center', justifyContent: 'center', textAlign: 'center',
        position: 'relative', overflow: 'hidden',
      }}
    >
      {/* Full-bleed horizon, pinned to the floor of the viewport and behind
          everything. pointerEvents off so it never swallows a tap meant for the
          rules link sitting above it.

          The band has a BOUNDED height and uses "slice", not "meet". Letting it
          keep its 4:1 ratio at full width looked right in a static mockup and
          was wrong in the browser: on a 1280px window the artwork became 320px
          tall, which put the sun — 38 units down a 160-unit viewBox — straight
          through the middle of the scoring legend. "slice" fills the width and
          crops the sky instead, so the horizon stays a horizon at every size.
          The cost is the sun cropping out on wide windows, which is the right
          thing to lose: this is a phone-first app. */}
      <MountainRidge
        height={null}
        sun="var(--ember)"
        ridge="var(--accent)"
        crest="var(--frost)"
        preserveAspectRatio="xMidYMax slice"
        style={{
          position: 'absolute', left: 0, right: 0, bottom: 0,
          width: '100%', height: 'min(30vh, 200px)',
          zIndex: 0, pointerEvents: 'none',
        }}
      />

      <div style={{
        position: 'relative', zIndex: 1,
        width: '100%', maxWidth: 380,
        opacity: show ? 1 : 0, transition: 'opacity .5s',
      }}>
        <div style={{ display: 'flex', justifyContent: 'center' }}><BaawaLogo /></div>

        <p style={{
          fontFamily: "'Instrument Serif', serif", fontStyle: 'italic',
          fontSize: 19, color: 'var(--bone)', margin: '22px 0 7px',
        }}>
          Premier League 2026-27
        </p>
        <p style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.6, margin: '0 0 26px' }}>
          Six short leagues, break to break. Predict every score, play one joker and
          one wildcard a week, and settle it among friends.
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <Link className="btn btn-primary" to="/signup">Create an account</Link>
          <Link className="btn btn-ghost" to="/login">I already have one</Link>
          {/* The front door for someone who has no account and is not going to
              make one — the league is worth seeing on its own. */}
          <Link className="btn btn-ghost" to="/leaderboard"
            style={{ color: 'var(--accent)' }}>Look around without an account →</Link>
        </div>

        {/* One legend, one grammar, mono numerals so the figures line up. */}
        <div style={{
          display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '9px 12px',
          margin: '24px 0 0', fontSize: 11, color: 'var(--text-muted)', textAlign: 'left',
        }}>
          {LEGEND.map(item => (
            <div key={item.label} style={{
              display: 'flex', justifyContent: 'space-between',
              borderTop: '1px solid var(--border)', paddingTop: 7,
            }}>
              <span>{item.label}</span>
              <span style={{ fontFamily: 'var(--font-mono)', color: item.tone }}>{item.value}</span>
            </div>
          ))}
        </div>

        <p style={{
          fontFamily: "'Instrument Serif', serif", fontStyle: 'italic',
          fontSize: 15, color: 'var(--accent)', marginTop: 30,
        }}>
          See you at the summit.
        </p>
        <Link to="/rules" style={{
          fontSize: 12, color: 'var(--text-muted)', display: 'inline-block', marginTop: 14,
        }}>
          Read the rules first →
        </Link>
      </div>
    </div>
  )
}
