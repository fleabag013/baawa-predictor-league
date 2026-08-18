import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import TeamCrest from './TeamCrest'
import FormDots from './FormDots'
import { getClubSnapshot, getClubForm } from '../services/predictions'
import { formatKickoffIST } from '../utils/time'

/**
 * Your club, on your dashboard.
 *
 * The badge on the profile was decoration. This is what makes picking one worth
 * doing: where they are, what they just did, who is next.
 *
 * Renders nothing when no club is set, and each of the three rows renders
 * independently — in August there is a fixture but no table and no last result,
 * and that should show a card with one row rather than no card.
 */
export default function ClubStrip({ club, crest }) {
  const [snap, setSnap] = useState(null)
  const [form, setForm] = useState(null)

  useEffect(() => {
    if (!club) return
    let active = true
    getClubSnapshot(club)
      .then(s => { if (active) setSnap(s) })
      .catch(err => console.warn('[club strip]', err.message))
    getClubForm()
      .then(f => { if (active) setForm(f?.[club] ?? null) })
      .catch(() => {})
    return () => { active = false }
  }, [club])

  if (!club) return null

  const t = snap?.table
  const nothingYet = !t && !snap?.last && !snap?.next

  return (
    <div style={{
      background: 'var(--card)', border: '1px solid var(--border)',
      borderRadius: 12, padding: '14px 16px', marginBottom: 12,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <TeamCrest src={t?.crest ?? crest} alt={club} size={28} />
        <span style={{ flex: 1, fontSize: 14, fontWeight: 600, minWidth: 0,
                       overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {club}
        </span>
        {t && (
          <Link to="/table" style={{ textDecoration: 'none', textAlign: 'right', flexShrink: 0 }}>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 15, color: 'var(--accent)' }}>
              {ordinal(t.position)}
            </span>
            <span style={{ fontSize: 11, color: 'var(--text-muted)', marginLeft: 6 }}>
              {t.points} pts
            </span>
          </Link>
        )}
      </div>

      {form && (
        <div style={{ marginTop: 9 }}><FormDots form={form} size={13} /></div>
      )}

      {snap?.last && (
        <Row label="Last">
          {snap.last.home} <Mono>{snap.last.home_score}–{snap.last.away_score}</Mono> {snap.last.away}
        </Row>
      )}

      {snap?.next && (
        <Row label="Next">
          {snap.next.home} v {snap.next.away}
          <span style={{ color: 'var(--text-muted)' }}> · {formatKickoffIST(snap.next.kickoff)}</span>
        </Row>
      )}

      {nothingYet && (
        <p style={{ fontSize: 11.5, color: 'var(--text-muted)', margin: '9px 0 0' }}>
          Their table position and fixtures appear once the season starts.
        </p>
      )}
    </div>
  )
}

function Row({ label, children }) {
  return (
    <div style={{ display: 'flex', gap: 8, marginTop: 8, fontSize: 12, alignItems: 'baseline' }}>
      <span style={{
        fontSize: 9.5, textTransform: 'uppercase', letterSpacing: '.06em',
        color: 'var(--text-muted)', width: 30, flexShrink: 0,
      }}>{label}</span>
      <span style={{ flex: 1, minWidth: 0 }}>{children}</span>
    </div>
  )
}

const Mono = ({ children }) => (
  <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--bone)' }}>{children}</span>
)

/** 1st, 2nd, 3rd, 4th … 11th, 12th, 13th. The teens are the whole problem. */
function ordinal(n) {
  if (n == null) return '—'
  const teen = n % 100
  if (teen >= 11 && teen <= 13) return `${n}th`
  return `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th'}`
}
