import { impliedPercents, oddsAge } from '../utils/odds'

/**
 * What the bookmakers make of a fixture, as three percentages and a bar.
 *
 * Display only. It has no bearing on points — an outsider coming in is worth
 * exactly what a favourite is, and the caption says so, because that is the
 * first thing anyone asks when odds appear in a prediction game.
 *
 * Renders nothing at all when there are no prices. Bookmakers post Premier
 * League markets a week or two ahead, so for most of the season the back half
 * of the fixture list simply has none, and a row of dashes there would read as
 * something being broken.
 */
export default function OddsBar({ match, compact = false }) {
  const p = impliedPercents(match?.odds_home, match?.odds_draw, match?.odds_away)
  if (!p) return null

  const segs = [
    { pc: p.home, color: 'var(--accent)' },
    { pc: p.draw, color: 'var(--text-muted)' },
    { pc: p.away, color: 'var(--gold)' },
  ]

  const title = `Market view from ${match.odds_books ?? '?'} bookmakers`
              + `${match.odds_updated_at ? `, updated ${oddsAge(match.odds_updated_at)}` : ''}`
              + '. Shown for interest — it does not affect scoring.'

  return (
    <div title={title} style={{ marginTop: compact ? 8 : 12 }}>
      {/* The numbers go on both variants. A bar on its own is a coloured
          rectangle nobody can read — on the fixture list, where there is no
          caption underneath, it would be pure decoration. */}
      <div style={{
        display: 'flex', justifyContent: 'space-between',
        fontFamily: 'var(--font-mono)', fontSize: compact ? 9.5 : 10.5,
        color: 'var(--text-muted)', marginBottom: 4,
      }}>
        <span style={{ color: 'var(--accent)' }}>{p.home}%</span>
        <span>DRAW {p.draw}%</span>
        <span style={{ color: 'var(--gold)' }}>{p.away}%</span>
      </div>

      <div style={{
        display: 'flex', height: compact ? 4 : 5, borderRadius: 3,
        overflow: 'hidden', background: 'var(--border)',
      }}>
        {segs.map((s, i) => (
          <div key={i} style={{ width: `${s.pc}%`, background: s.color, opacity: 0.85 }} />
        ))}
      </div>

      {!compact && (
        <div style={{ fontSize: 9.5, color: 'var(--text-muted)', marginTop: 4, letterSpacing: '.02em' }}>
          Bookies&rsquo; chances{match.odds_books ? ` · ${match.odds_books} books` : ''} · no effect on points
        </div>
      )}
    </div>
  )
}
