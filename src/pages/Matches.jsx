import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  subscribeToMatches,
  getActiveMatchday,
  groupByMatchday,
  MATCHDAY_ORDER,
  MATCHDAY_LABELS,
  statusLabel,
  isLive,
  isFinished,
  formatKickoff,
} from '../services/matches'

const GROUP_STAGE = ['MD1', 'MD2', 'MD3']
const KNOCKOUT    = ['R32', 'R16', 'QF', 'SF', '3RD', 'Final']

// ── Match card ────────────────────────────────────────────────────────────────

function MatchCard({ match, isActive }) {
  const finished = isFinished(match.status)
  const live     = isLive(match.status)
  const hasScore = match.homeScore !== null && match.awayScore !== null

  return (
    <div style={{
      background:   'var(--card)',
      border:       `1px solid ${live ? 'rgba(196,122,58,0.4)' : 'var(--border)'}`,
      borderRadius: 12,
      padding:      '16px 18px',
      display:      'flex',
      flexDirection: 'column',
      gap:          12,
      position:     'relative',
      overflow:     'hidden',
      transition:   'border-color 0.2s',
    }}>
      {/* Live pulse */}
      {live && (
        <div style={{
          position: 'absolute', top: 10, right: 12,
          display: 'flex', alignItems: 'center', gap: 5,
        }}>
          <div style={{
            width: 7, height: 7, borderRadius: '50%',
            background: 'var(--accent)',
            boxShadow: '0 0 6px var(--accent)',
            animation: 'pulse 1.2s ease-in-out infinite',
          }} />
          <span style={{ fontSize: 11, color: 'var(--accent)', fontWeight: 700, letterSpacing: '0.06em' }}>
            LIVE
          </span>
        </div>
      )}

      {/* Group label */}
      {match.group && (
        <p style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
          {match.group}
        </p>
      )}

      {/* Teams row */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        {/* Home */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
          <img
            src={match.homeLogo}
            alt={match.home}
            style={{ width: 36, height: 36, objectFit: 'contain' }}
            onError={e => { e.target.style.display = 'none' }}
          />
          <span style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.3 }}>{match.home}</span>
        </div>

        {/* Score / VS */}
        <div style={{ textAlign: 'center', minWidth: 64 }}>
          {hasScore ? (
            <div style={{
              fontFamily:  'var(--font-mono)',
              fontSize:    26,
              letterSpacing: '0.04em',
              color:       finished ? 'var(--text)' : 'var(--accent)',
              lineHeight:  1,
            }}>
              {match.homeScore} – {match.awayScore}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>VS</span>
            </div>
          )}

          {/* Status badge */}
          <div style={{ marginTop: 6 }}>
            {live ? (
              <span style={{
                fontSize: 10, fontWeight: 700, color: 'var(--accent)',
                textTransform: 'uppercase', letterSpacing: '0.06em',
              }}>
                {statusLabel(match.status)}
              </span>
            ) : finished ? (
              <span style={{
                fontSize: 10, color: 'var(--text-muted)',
                textTransform: 'uppercase', letterSpacing: '0.06em',
              }}>
                {statusLabel(match.status)}
              </span>
            ) : (
              <span style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                {formatKickoff(match.kickoff)}
              </span>
            )}
          </div>
        </div>

        {/* Away */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
          <img
            src={match.awayLogo}
            alt={match.away}
            style={{ width: 36, height: 36, objectFit: 'contain' }}
            onError={e => { e.target.style.display = 'none' }}
          />
          <span style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.3, textAlign: 'right' }}>{match.away}</span>
        </div>
      </div>

      {/* Venue */}
      {match.venue && (
        <p style={{ fontSize: 11, color: 'var(--text-muted)', textAlign: 'center' }}>
          📍 {match.venue}
        </p>
      )}
    </div>
  )
}

// ── Round section ─────────────────────────────────────────────────────────────

function RoundSection({ matchday, matches, active }) {
  const label      = MATCHDAY_LABELS[matchday] ?? matchday
  const isActive   = matchday === active
  const allDone    = matches.every(m => isFinished(m.status))
  const hasStarted = matches.some(m => isFinished(m.status) || isLive(m.status))

  return (
    <div style={{ marginBottom: 32 }}>
      {/* Round header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
        <h2 style={{ fontFamily: 'var(--font-heading)', fontSize: 22, color: 'var(--text)' }}>
          {label}
        </h2>
        {isActive && (
          <span style={{
            fontSize: 10, fontWeight: 700, padding: '3px 10px',
            background: 'rgba(196,122,58,0.12)', color: 'var(--accent)',
            border: '1px solid rgba(196,122,58,0.3)', borderRadius: 20,
            textTransform: 'uppercase', letterSpacing: '0.08em',
          }}>
            Active
          </span>
        )}
        {allDone && (
          <span style={{
            fontSize: 10, fontWeight: 700, padding: '3px 10px',
            background: 'rgba(122,139,160,0.1)', color: 'var(--text-muted)',
            border: '1px solid var(--border)', borderRadius: 20,
            textTransform: 'uppercase', letterSpacing: '0.08em',
          }}>
            Complete
          </span>
        )}
      </div>

      {/* Match cards */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {matches.map(m => (
          <MatchCard key={m.id} match={m} isActive={isActive} />
        ))}
      </div>
    </div>
  )
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function Matches() {
  const nav = useNavigate()
  const [matches, setMatches]   = useState([])
  const [loading, setLoading]   = useState(true)
  const [stageTab, setStageTab] = useState('group') // 'group' | 'knockout'

  useEffect(() => {
    const unsub = subscribeToMatches(data => {
      setMatches(data)
      setLoading(false)
    })
    return unsub
  }, [])

  const active  = getActiveMatchday(matches)
  const grouped = groupByMatchday(matches)

  const groupRounds    = GROUP_STAGE.filter(md => grouped[md])
  const knockoutRounds = KNOCKOUT.filter(md => grouped[md])

  const activeIsKnockout = KNOCKOUT.includes(active)

  // Auto-switch tab to knockout when active matchday is in knockout
  useEffect(() => {
    if (activeIsKnockout) setStageTab('knockout')
  }, [activeIsKnockout])

  const shownRounds = stageTab === 'group' ? groupRounds : knockoutRounds

  return (
    <div
      className="page fade-in"
      style={{ justifyContent: 'flex-start', paddingTop: 32, paddingBottom: 48, alignItems: 'stretch' }}
    >
      <div style={{ width: '100%', maxWidth: 540, margin: '0 auto' }}>

        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
          <div>
            <p style={{ fontFamily: 'var(--font-heading)', fontSize: 11, letterSpacing: '0.25em', color: 'var(--accent)', marginBottom: 2 }}>
              BPL 2026
            </p>
            <h1 style={{ fontFamily: 'var(--font-heading)', fontSize: 32, color: 'var(--text)' }}>
              Matches
            </h1>
          </div>
          <button
            className="btn btn-ghost"
            style={{ width: 'auto', padding: '8px 14px' }}
            onClick={() => nav('/dashboard')}
          >
            ← Dashboard
          </button>
        </div>

        {/* Active matchday banner */}
        {active && (
          <div style={{
            background: 'rgba(196,122,58,0.06)',
            border:     '1px solid rgba(196,122,58,0.2)',
            borderRadius: 10,
            padding:    '10px 16px',
            marginBottom: 20,
            display:    'flex',
            alignItems: 'center',
            gap:        10,
          }}>
            <span style={{ fontSize: 16 }}>⚽</span>
            <div>
              <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>Predictions open for </span>
              <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--accent)' }}>
                {MATCHDAY_LABELS[active] ?? active}
              </span>
            </div>
          </div>
        )}

        {/* Stage tabs */}
        <div className="tabs" style={{ marginBottom: 24 }}>
          <button
            className={`tab${stageTab === 'group' ? ' active' : ''}`}
            onClick={() => setStageTab('group')}
          >
            Group Stage
          </button>
          <button
            className={`tab${stageTab === 'knockout' ? ' active' : ''}`}
            onClick={() => setStageTab('knockout')}
          >
            Knockout
          </button>
        </div>

        {/* Content */}
        {loading ? (
          <div style={{ textAlign: 'center', padding: 60 }}>
            <span className="spinner" />
            <p style={{ color: 'var(--text-muted)', fontSize: 13, marginTop: 16 }}>Loading matches…</p>
          </div>
        ) : shownRounds.length === 0 ? (
          <div style={{
            textAlign: 'center', padding: '48px 24px',
            background: 'var(--card)', borderRadius: 16,
            border: '1px solid var(--border)',
          }}>
            <p style={{ fontSize: 32, marginBottom: 12 }}>
              {stageTab === 'group' ? '📅' : '🏆'}
            </p>
            <p style={{ fontWeight: 600, marginBottom: 6 }}>
              {stageTab === 'group' ? 'No group stage matches yet' : 'Knockout fixtures not confirmed yet'}
            </p>
            <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              {stageTab === 'group'
                ? 'Ask the admin to sync fixtures from the Admin Panel.'
                : 'Knockout teams will appear here once the group stage is complete.'}
            </p>
          </div>
        ) : (
          shownRounds.map(md => (
            <RoundSection
              key={md}
              matchday={md}
              matches={grouped[md]}
              active={active}
            />
          ))
        )}
      </div>

      {/* Pulse keyframe */}
      <style>{`
        @keyframes pulse {
          0%, 100% { opacity: 1; transform: scale(1); }
          50%       { opacity: 0.5; transform: scale(0.8); }
        }
      `}</style>
    </div>
  )
}
