/**
 * Last five results, most recent on the RIGHT.
 *
 * club_form hands them over newest-first, which is the sensible order for a
 * query and the wrong one for a reader: every table, broadcast graphic and
 * matchday programme runs form left-to-right through time, so the newest
 * result sits at the end. Reversed here, at the point of display, rather than
 * in the view — the ordering the database guarantees is worth keeping stable.
 *
 * Letters rather than bare colour: a red dot and a green dot are the same dot
 * to a red-green colourblind reader, and about one man in twelve is. The colour
 * is the quick read, the letter is the actual information.
 */
const STYLE = {
  W: { bg: 'rgba(74,158,90,0.22)',  fg: '#5FBF74' },
  D: { bg: 'rgba(122,139,160,0.18)', fg: 'var(--text-muted)' },
  L: { bg: 'rgba(220,90,90,0.18)',   fg: 'var(--red)' },
}

export default function FormDots({ form, size = 14 }) {
  if (!form) return null
  return (
    <span style={{ display: 'inline-flex', gap: 2, verticalAlign: 'middle' }}
      title={`Last ${form.length}, oldest to newest: ${form.split('').reverse().join(' ')}`}>
      {form.split('').reverse().map((r, i) => {
        const s = STYLE[r] ?? STYLE.D
        return (
          <span key={i} style={{
            width: size, height: size, borderRadius: 3,
            background: s.bg, color: s.fg,
            fontSize: size - 5, lineHeight: `${size}px`, textAlign: 'center',
            fontFamily: 'var(--font-mono)', fontWeight: 700,
          }}>{r}</span>
        )
      })}
    </span>
  )
}
