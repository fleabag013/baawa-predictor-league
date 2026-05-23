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
 *   height  — rendered height in px (default 80); width scales proportionally
 *   style   — additional inline styles on the <svg> element
 *   className
 */
export default function BaawaLogo({ height = 80, style, className }) {
  return (
    <svg
      viewBox="0 0 320 112"
      height={height}
      style={{ display: 'block', overflow: 'visible', ...style }}
      className={className}
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Baawa Predictor League"
    >
      {/* ── Wordmark ── */}
      <text
        x="160"
        y="68"
        textAnchor="middle"
        fontFamily="'Instrument Serif', Georgia, 'Times New Roman', serif"
        fontStyle="italic"
        fontSize="68"
        letterSpacing="-1.4"
      >
        <tspan fill="#F1E9D8">baawa</tspan>
        <tspan fill="#C47A3A">.</tspan>
      </text>

      {/* ── Left rule ── */}
      <line
        x1="12" y1="83"
        x2="108" y2="83"
        stroke="#F1E9D8" strokeWidth="0.65" opacity="0.38"
      />

      {/* ── Mountain ridge (6-vertex polyline) ── */}
      <polyline
        points="108,83 120,74 130,81 143,69 156,81 167,74 178,83"
        fill="none"
        stroke="#F1E9D8"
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
        stroke="#F1E9D8" strokeWidth="0.65" opacity="0.38"
      />

      {/* ── Label ── */}
      <text
        x="157"
        y="103"
        textAnchor="middle"
        fontFamily="'Geist', 'DM Sans', system-ui, sans-serif"
        fontSize="9"
        letterSpacing="4.5"
        fill="#F1E9D8"
        opacity="0.48"
      >
        PREDICTOR LEAGUE
      </text>
    </svg>
  )
}
