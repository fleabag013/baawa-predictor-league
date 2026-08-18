import { useEffect, useRef } from 'react'
import TeamCrest from './TeamCrest'
import OddsBar from './OddsBar'
import FormDots from './FormDots'
import { formatKickoffIST } from '../utils/time'
import { formatCountdown, msUntilLock, isMatchLocked, isFinished } from '../services/predictions'

/**
 * One fixture: crests, score inputs, countdown, and the two chip pills.
 *
 * Rebuilt rather than patched. The World Cup card carried stage-dependent point
 * values, betting odds and a stats panel, none of which apply here, and it knew
 * about only one chip. Everything that carries the feel — 52×52 mono inputs,
 * the countdown flipping red inside the final hour, inputs being REPLACED by a
 * read-only display once locked — is reproduced.
 */

const CHIPS = {
  joker:    { glyph: '⚡', on: 'Joker ON',    idle: 'Use Joker',    move: 'Move Joker Here',
              hint: 'Doubles this match — 6 for the outcome, 10 for an exact score.' },
  wildcard: { glyph: '🛡', on: 'Wildcard ON', idle: 'Use Wildcard', move: 'Move Wildcard Here',
              hint: 'If this pick is wrong it still scores 2. Wasted if you get it right.' },
}

export default function MatchCard({
  match, now = Date.now(), prediction, chip,
  jokerUsedElsewhere, wildcardUsedElsewhere,
  saving, readOnly, onScoreChange, onChip, onStatsClick, form = {},
}) {
  const locked   = isMatchLocked(match, now) || readOnly
  const finished = isFinished(match)
  const live     = match.status === 'live'
  const untilLock = msUntilLock(match, now)
  const urgent   = untilLock > 0 && untilLock < 3600_000

  const homeRef = useRef(null)

  // Suppress number-input spinners once, globally.
  useEffect(() => {
    if (document.getElementById('mc-spin-style')) return
    const el = document.createElement('style')
    el.id = 'mc-spin-style'
    el.textContent = `
      input[type=number]::-webkit-outer-spin-button,
      input[type=number]::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0 }
      @keyframes mcPulse   { 0%,100%{opacity:1} 50%{opacity:.35} }
      @keyframes mcCdPulse { 0%,100%{opacity:1} 50%{opacity:.5} }
    `
    document.head.appendChild(el)
  }, [])

  const tappable = finished && !!onStatsClick

  return (
    <div
      onClick={tappable ? () => onStatsClick(match) : undefined}
      style={{
        background: 'var(--card)', borderRadius: 12, padding: '14px 16px',
        border: live ? '1px solid rgba(196,122,58,0.4)' : '1px solid var(--border)',
        opacity: finished && prediction?.points == null ? 0.7 : 1,
        cursor: tappable ? 'pointer' : 'default',
      }}>
      {/* countdown / status */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{formatKickoffIST(match.kickoff)}</span>
        {finished ? (
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Full time</span>
        ) : live ? (
          <span style={{ fontSize: 11, color: 'var(--accent)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--accent)', animation: 'mcPulse 1.2s infinite' }} />
            LIVE
          </span>
        ) : locked ? (
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>🔒 Locked</span>
        ) : (
          <span style={{
            fontFamily: 'var(--font-mono)', fontSize: 11,
            color: urgent ? 'var(--red)' : 'var(--text-muted)',
            fontWeight: urgent ? 700 : 400,
            animation: urgent ? 'mcCdPulse 1.4s infinite' : 'none',
          }}>
            {urgent && '⚠️ '}Locks in {formatCountdown(untilLock)}
          </span>
        )}
      </div>

      {/* teams + score */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <Team name={match.home} logo={match.home_logo} align="flex-start" form={form[match.home]} />

        {locked || finished ? (
          <ReadOnlyScore match={match} prediction={prediction} finished={finished} />
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            <ScoreInput ref={homeRef} value={prediction?.home_score}
              onChange={v => onScoreChange?.('home_score', v)} label={`${match.home} score`} />
            <span style={{ fontSize: 18, color: 'var(--text-muted)' }}>–</span>
            <ScoreInput value={prediction?.away_score}
              onChange={v => onScoreChange?.('away_score', v)} label={`${match.away} score`} />
          </div>
        )}

        <Team name={match.away} logo={match.away_logo} align="flex-end" form={form[match.away]} />
      </div>

      {/* The market's read on the fixture. Hidden once it is over — the result
          is right there, and the odds beside it would just be noise. */}
      {!finished && <OddsBar match={match} />}

      {/* chips + save status */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, gap: 8 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {!finished && !readOnly && (
            <>
              <ChipPill kind="joker"    active={chip === 'joker'}
                elsewhere={jokerUsedElsewhere} locked={locked}
                blocked={chip === 'wildcard'} onClick={() => onChip?.('joker')} />
              <ChipPill kind="wildcard" active={chip === 'wildcard'}
                elsewhere={wildcardUsedElsewhere} locked={locked}
                blocked={chip === 'joker'} onClick={() => onChip?.('wildcard')} />
            </>
          )}
          {finished && chip && (
            <span style={{ fontSize: 11, color: 'var(--gold)' }}>{CHIPS[chip].glyph} {CHIPS[chip].on}</span>
          )}
        </div>

        <div style={{ fontSize: 11, whiteSpace: 'nowrap' }}>
          {finished && prediction?.points != null ? (
            <span style={{
              fontFamily: 'var(--font-mono)', padding: '3px 8px', borderRadius: 20,
              background: prediction.points > 0 ? 'var(--clay-bg)' : 'transparent',
              color: prediction.points > 0 ? 'var(--accent)' : 'var(--text-muted)',
            }}>+{prediction.points} pts</span>
          ) : saving === 'saving' ? <span style={{ color: 'var(--text-muted)' }}>Saving…</span>
            : saving === 'saved' ? <span style={{ color: 'var(--accent)' }}>✓ Saved</span>
            : saving === 'error' ? <span style={{ color: 'var(--red)' }}>⚠ Error</span>
            : null}
        </div>
      </div>

      {tappable && (
        <div style={{ fontSize: 11, color: 'var(--text-muted)', textAlign: 'right', marginTop: 8 }}>
          Tap for match stats →
        </div>
      )}
    </div>
  )
}

function Team({ name, logo, align, form }) {
  return (
    <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: align, gap: 4 }}>
      <TeamCrest src={logo} alt={name} size={32} />
      <span style={{
        fontSize: 12, fontWeight: 600, color: 'var(--text)',
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%',
        textAlign: align === 'flex-end' ? 'right' : 'left',
      }}>{name}</span>
      {/* Nothing at all before a club has played, rather than five grey blanks
          that read as five draws. */}
      {form && <FormDots form={form} size={12} />}
    </div>
  )
}

function ScoreInput({ value, onChange, label }) {
  return (
    <input
      type="number" min="0" max="99" step="1" inputMode="numeric"
      aria-label={label}
      value={value ?? ''} placeholder="–"
      onChange={e => onChange(e.target.value)}
      style={{
        width: 52, height: 52, borderRadius: 8, textAlign: 'center',
        background: 'var(--card-hover)', border: '1px solid var(--border)',
        color: 'var(--accent)', fontFamily: 'var(--font-mono)', fontSize: 22,
        outline: 'none', MozAppearance: 'textfield',
      }}
    />
  )
}

function ReadOnlyScore({ match, prediction, finished }) {
  const mine = prediction && prediction.home_score != null
    ? `${prediction.home_score} – ${prediction.away_score}` : '? – ?'
  return (
    <div style={{ textAlign: 'center', flexShrink: 0, minWidth: 120 }}>
      <div style={{
        fontFamily: 'var(--font-mono)', fontSize: 24,
        color: finished ? 'var(--text)' : 'var(--accent)',
      }}>
        {finished ? `${match.home_score ?? '–'} – ${match.away_score ?? '–'}` : mine}
      </div>
      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
        {finished ? (prediction ? `Pick: ${mine}` : 'No pick') : 'Your pick'}
      </div>
    </div>
  )
}

function ChipPill({ kind, active, elsewhere, locked, blocked, onClick }) {
  const meta = CHIPS[kind]
  const disabled = locked || blocked
  const label = active ? meta.on : elsewhere ? meta.move : meta.idle

  return (
    <button
      type="button" onClick={disabled ? undefined : onClick} disabled={disabled}
      title={blocked ? 'Your other chip is on this match — they cannot share one.' : meta.hint}
      style={{
        padding: '5px 12px', borderRadius: 20, fontSize: 12, fontWeight: 600,
        transition: 'all 0.18s', cursor: disabled ? 'not-allowed' : 'pointer',
        background: active ? 'rgba(251,146,60,0.15)' : 'rgba(122,139,160,0.1)',
        border: active ? '1px solid rgba(251,146,60,0.3)' : '1px solid transparent',
        color: active ? 'var(--gold)' : elsewhere ? 'var(--accent)' : 'var(--text-muted)',
        opacity: disabled ? 0.45 : 1,
      }}>
      {locked ? '🔒' : meta.glyph} {locked ? `${kind === 'joker' ? 'Joker' : 'Wildcard'} Locked` : label}
    </button>
  )
}
