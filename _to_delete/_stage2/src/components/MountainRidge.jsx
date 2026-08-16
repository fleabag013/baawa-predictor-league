/**
 * MountainRidge — layered SVG mountain illustration
 * Used as a background element on the Landing hero and as an empty-state illustration.
 *
 * Props:
 *   width   — svg width (default "100%")
 *   height  — svg height (default 160)
 *   style   — extra inline styles on the <svg>
 *   opacity — overall opacity (default 1)
 */
export default function MountainRidge({ width = '100%', height = 160, style, opacity = 1 }) {
  return (
    <svg
      viewBox="0 0 640 160"
      width={width}
      height={height}
      style={{ display: 'block', ...style }}
      opacity={opacity}
      preserveAspectRatio="xMidYMax meet"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      {/* Clay sun — high up in the sky */}
      <circle cx="320" cy="38" r="22" fill="#C47A3A" opacity="0.22" />
      <circle cx="320" cy="38" r="14" fill="#C47A3A" opacity="0.30" />
      <circle cx="320" cy="38" r="7"  fill="#C47A3A" opacity="0.55" />

      {/* Distant ridge — very faint sage */}
      <polygon
        points="0,160 60,110 110,130 170,90 220,118 270,80 320,105 370,78 420,108 470,88 530,115 580,95 640,120 640,160"
        fill="#8AA088"
        opacity="0.07"
      />

      {/* Mid ridge — sage */}
      <polygon
        points="0,160 40,130 90,150 150,108 200,132 255,95 310,118 340,88 390,112 440,92 495,118 550,98 610,125 640,105 640,160"
        fill="#8AA088"
        opacity="0.10"
      />

      {/* Foreground ridge — cream */}
      <polygon
        points="0,160 30,148 80,138 130,155 185,122 230,145 270,115 295,135 320,108 350,130 390,118 430,140 475,125 520,148 565,130 610,150 640,138 640,160"
        fill="#F1E9D8"
        opacity="0.08"
      />

      {/* Summit sparkle at the peak */}
      <circle cx="320" cy="108" r="2.5" fill="#C47A3A" opacity="0.6" />
    </svg>
  )
}
