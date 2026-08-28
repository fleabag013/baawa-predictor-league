import TeamCrest from './TeamCrest'

/**
 * The result nobody saw coming, and who did.
 *
 * The number is the market's own pre-match chance for what actually happened —
 * the same margin-free figure the odds bar shows on the fixture, so a player
 * who saw "11%" before kickoff sees "11%" here afterwards. Anything else would
 * read as the app marking its own homework.
 */
export default function UpsetCard({ upset }) {
  if (!upset) return null

  const { home, away, home_logo, away_logo, home_score, away_score,
          chance_pc, callers = [], exact_callers = [], gameweek, gameweek_complete } = upset

  const nobody = callers.length === 0

  return (
    <div style={{
      background: 'var(--card)', border: '1px solid var(--border)',
      borderRadius: 14, padding: '16px 18px', marginBottom: 16,
    }}>
      <div style={{
        display: 'flex', justifyContent: 'space-between', alignItems: 'baseline',
        marginBottom: 12,
      }}>
        <span style={{
          fontSize: 11, textTransform: 'uppercase', letterSpacing: '.08em', color: 'var(--gold)',
        }}>
          {gameweek_complete ? 'Upset of the gameweek' : 'Biggest shock so far'}
        </span>
        <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>GW{gameweek}</span>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
        <TeamCrest src={home_logo} alt={home} size={22} />
        <span style={{ flex: 1, fontSize: 13, minWidth: 0, overflow: 'hidden',
                       textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{home}</span>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 16, color: 'var(--text)' }}>
          {home_score}–{away_score}
        </span>
        <span style={{ flex: 1, fontSize: 13, textAlign: 'right', minWidth: 0, overflow: 'hidden',
                       textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{away}</span>
        <TeamCrest src={away_logo} alt={away} size={22} />
      </div>

      <div style={{
        display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 12,
        paddingTop: 12, borderTop: '1px solid var(--border)',
      }}>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 22, color: 'var(--gold)' }}>
          {chance_pc}%
        </span>
        <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
          is all the bookies gave it
        </span>
      </div>

      <div style={{ fontSize: 12.5, marginTop: 10, lineHeight: 1.6 }}>
        {nobody ? (
          <span style={{ color: 'var(--text-muted)' }}>Nobody called it. Not one of you.</span>
        ) : (
          <>
            <span style={{ color: 'var(--text-muted)' }}>
              Called by{' '}
            </span>
            <span style={{ color: 'var(--accent)' }}>{callers.join(', ')}</span>
            {/* The exact scoreline is a strictly smaller club, so it is worth
                naming separately rather than folding into the same list. */}
            {exact_callers.length > 0 && (
              <span style={{ color: 'var(--text-muted)' }}>
                {' — '}
                <span style={{ color: 'var(--gold)' }}>{exact_callers.join(', ')}</span>
                {exact_callers.length === 1 ? ' had the exact score' : ' had it exactly'}
              </span>
            )}
          </>
        )}
      </div>
    </div>
  )
}
