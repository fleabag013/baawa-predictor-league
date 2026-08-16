/**
 * BaawaLogo — inline SVG brand mark.
 *
 * Anatomy (brand doc §02):
 *   • Wordmark  "baawa" in Instrument Serif italic, Cream (#F1E9D8)
 *   • Dot       "."  in Clay (#C47A3A) — the ball, the sun
 *   • Rule      thin horizontal line interrupted by a mountain ridge
 *   • Label     "PREDICTOR LEAGUE" in Geist, uppercase, wide tracking
 *
 * Props:
 *   height  — rendered height in px (default 80); ignored when width is set
 *   width   — CSS width string e.g. "100%" or "min(380px, 90vw)"; height then auto-scales
 *   style   — additional inline styles on the <svg> element
 *   className
 *   color   — text/line colour (default: var(--text))
 */
export default function BaawaLogo({ height = 80, width, style, className, color }) {
  const textColor = color ?? 'var(--text)'
  return (
    <svg
      viewBox="0 0 320 112"
      height={width ? undefined : height}
      width={width ?? undefined}
      style={{ display: 'block', maxWidth: '100%', overflow: 'hidden', ...style }}
      className={className}
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Baawa Predictor League"
    >
      <style>{`
        .bpl-logo-text { fill: ${textColor}; }
        .bpl-logo-line { stroke: ${textColor}; }
      `}</style>
      {/* ── Wordmark ── */}
      <text
        x="160"
        y="68"
        textAnchor="middle"
        fontFamily="'Instrument Serif', serif"
        fontStyle="italic"
        fontSize="68"
        letterSpacing="-1.4"
      >
        <tspan style={{ fill: textColor }}>baawa</tspan>
        <tspan fill="#C47A3A">.</tspan>
      </text>

      {/* ── Left rule ── */}
      <line
        x1="12" y1="83"
        x2="108" y2="83"
        className="bpl-logo-line" strokeWidth="0.65" opacity="0.38"
      />

      {/* ── Mountain ridge (6-vertex polyline) ── */}
      <polyline
        points="108,83 120,74 130,81 143,69 156,81 167,74 178,83"
        fill="none"
        className="bpl-logo-line"
        strokeWidth="0.8"
        strokeLinejoin="round"
        opacity="0.6"
      />

      {/* ── Clay dot on peak ── */}
      <circle cx="143" cy="69" r="2.6" fill="#C47A3A" />

      {/* ── Right rule ── */}
      <line
        x1="182" y1="83"
        x2="308" y2="83"
        className="bpl-logo-line" strokeWidth="0.65" opacity="0.38"
      />

      {/* ── Label ── */}
      <text
        x="157"
        y="103"
        textAnchor="middle"
        fontFamily="'Geist', sans-serif"
        fontSize="9"
        letterSpacing="4.5"
        className="bpl-logo-text"
        opacity="0.48"
      >
        PREDICTOR LEAGUE
      </text>
    </svg>
  )
}
