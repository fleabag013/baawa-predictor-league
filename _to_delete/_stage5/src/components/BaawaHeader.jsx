/**
 * Consistent editorial page header used across all pages.
 *
 *   baawa.        ← Instrument Serif italic, cream
 *   predictions   ← Geist, small, bone, wide tracking
 */
export default function BaawaHeader({ page, style }) {
  return (
    <div style={style}>
      <p style={{
        fontFamily: "'Instrument Serif', serif",
        fontStyle: 'italic',
        fontSize: 26,
        color: 'var(--text)',
        lineHeight: 1,
        letterSpacing: '-0.01em',
        margin: 0,
      }}>
        baawa.
      </p>
      <p style={{
        fontFamily: 'var(--font-body)',
        fontSize: 11,
        color: 'var(--text-muted)',
        letterSpacing: '0.18em',
        lineHeight: 1,
        marginTop: 4,
      }}>
        {page}
      </p>
    </div>
  )
}
