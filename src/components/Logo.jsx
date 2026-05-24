/**
 * Baawa Predictor League — Logo component
 *
 * variant="full"  — Hero wordmark (landing page): baawa. + mountain ridge + PREDICTOR LEAGUE label
 * variant="small" — Compact wordmark (navbar/headers): baawa. only (no label)
 * variant="icon"  — Square icon: "b." only (favicon-style, mobile, small contexts)
 */
export default function Logo({ variant = 'small', height = 80, style, className }) {
  if (variant === 'icon') {
    // Just the "b." — compact navbar/icon use
    const w = height * 0.72
    return (
      <svg
        viewBox="0 0 52 72"
        height={height}
        width={w}
        style={style}
        className={className}
        aria-label="Baawa"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <text
          x="2"
          y="56"
          fontFamily="'Barlow Condensed', 'Impact', system-ui, sans-serif"
          fontWeight="800"
          fontStyle="italic"
          fontSize="60"
          letterSpacing="-2"
        >
          <tspan fill="#E8EEF4">b</tspan><tspan fill="#38BDF8">.</tspan>
        </text>
      </svg>
    )
  }

  if (variant === 'small') {
    // Compact wordmark — "baawa." no subtitle
    return (
      <svg
        viewBox="0 0 240 72"
        height={height}
        style={style}
        className={className}
        aria-label="Baawa Predictor League"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <text
          x="120"
          y="54"
          textAnchor="middle"
          fontFamily="'Barlow Condensed', 'Impact', system-ui, sans-serif"
          fontWeight="800"
          fontStyle="italic"
          fontSize="56"
          letterSpacing="-1.2"
        >
          <tspan fill="#E8EEF4">baawa</tspan><tspan fill="#38BDF8">.</tspan>
        </text>
      </svg>
    )
  }

  // variant="full" — hero logo with mountain ridge and label
  return (
    <svg
      viewBox="0 0 320 128"
      height={height}
      style={style}
      className={className}
      aria-label="Baawa Predictor League"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      {/* Wordmark */}
      <text
        x="160"
        y="70"
        textAnchor="middle"
        fontFamily="'Barlow Condensed', 'Impact', system-ui, sans-serif"
        fontWeight="800"
        fontStyle="italic"
        fontSize="68"
        letterSpacing="-1.4"
      >
        <tspan fill="#E8EEF4">baawa</tspan><tspan fill="#38BDF8">.</tspan>
      </text>

      {/* Left rule */}
      <line x1="12" y1="85" x2="102" y2="85" stroke="#E8EEF4" strokeWidth="0.65" opacity="0.25" />

      {/* Mountain ridge — distant (mist) */}
      <polyline
        points="104,85 112,76 120,82 130,70 140,78 150,72 160,80"
        fill="none"
        stroke="#6B87A4"
        strokeWidth="0.9"
        strokeLinejoin="round"
        opacity="0.4"
      />

      {/* Mountain ridge — foreground (snow) */}
      <polyline
        points="108,85 118,78 126,83 136,73 146,80 156,75 166,83 176,77 184,85"
        fill="none"
        stroke="#E8EEF4"
        strokeWidth="0.9"
        strokeLinejoin="round"
        opacity="0.5"
      />

      {/* Glacier dot — summit marker */}
      <circle cx="136" cy="73" r="2.8" fill="#38BDF8" />

      {/* Right rule */}
      <line x1="188" y1="85" x2="308" y2="85" stroke="#E8EEF4" strokeWidth="0.65" opacity="0.25" />

      {/* Subtitle */}
      <text
        x="160"
        y="110"
        textAnchor="middle"
        fontFamily="'Barlow Condensed', 'Geist', system-ui, sans-serif"
        fontWeight="600"
        fontSize="9"
        letterSpacing="4.5"
        fill="#E8EEF4"
        opacity="0.4"
      >
        PREDICTOR LEAGUE
      </text>
    </svg>
  )
}
