/**
 * MountainRidge — layered SVG mountain illustration
 * Used as a background element on the Landing hero and as an empty-state illustration.
 *
 * Props:
 *   width   — svg width (default "100%")
 *   height  — svg height (default 160). Pass null to drop the attribute entirely
 *             and let CSS size it; with `style={{ height: 'auto' }}` the artwork
 *             then keeps its own 4:1 ratio instead of being letterboxed inside a
 *             box of the wrong shape. See the note below.
 *   style   — extra inline styles on the <svg>
 *   opacity — overall opacity (default 1)
 *   sun     — colour of the sun and the summit spark
 *   ridge   — colour of the two back ridges
 *   crest   — colour of the foreground ridge
 *   preserveAspectRatio — default "xMidYMax meet" fits the whole artwork inside
 *             the box. Pass "xMidYMax slice" to fill the box and crop the sky
 *             instead, which is what a full-bleed horizon band wants.
 *
 * ── On height and the empty sky ─────────────────────────────────────────────
 * The viewBox is 640x160 — four to one. Render it into a box that is not four
 * to one, as `height={160}` inside a 340px column does, and preserveAspectRatio
 * "meet" scales the artwork to fit and bottom-aligns it, leaving the rest of the
 * box as empty sky. On the landing page that was 65px of nothing between the
 * scoring legend and the mountains, which read as a spacing mistake because it
 * looked exactly like one.
 *
 * ── On the colours ──────────────────────────────────────────────────────────
 * The defaults are the ORIGINAL cream/sage/clay palette, which the app moved
 * away from when it went to Mountain Dark. They are kept as defaults so the
 * empty state on /picks-left renders exactly as it did before; the landing page
 * passes the current palette explicitly.
 */
import { useId } from 'react'

export default function MountainRidge({
  width = '100%', height = 160, style, opacity = 1,
  sun = '#C47A3A', ridge = '#8AA088', crest = '#F1E9D8',
  preserveAspectRatio = 'xMidYMax meet',
}) {
  // Two ridges on one page would otherwise share a gradient id and the second
  // would silently steal the first's fill.
  const sunId = `ridge-sun-${useId().replace(/:/g, '')}`
  return (
    <svg
      viewBox="0 0 640 160"
      width={width}
      height={height}
      style={{ display: 'block', ...style }}
      opacity={opacity}
      preserveAspectRatio={preserveAspectRatio}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      {/* Sun, high in the sky.
          This used to be three concentric circles of increasing opacity. At the
          small inline size that read as a sun; blown up to fill a phone width it
          read as a dartboard — three hard rings with visible seams. One circle
          with a radial falloff holds up at any scale. */}
      <defs>
        <radialGradient id={sunId}>
          <stop offset="0%"   stopColor={sun} stopOpacity="0.66" />
          <stop offset="28%"  stopColor={sun} stopOpacity="0.36" />
          <stop offset="64%"  stopColor={sun} stopOpacity="0.12" />
          <stop offset="100%" stopColor={sun} stopOpacity="0" />
        </radialGradient>
      </defs>
      {/* r=22 is not arbitrary. With the landing page's full-bleed band the top
          of this viewBox is cropped on wide windows, and at r=26 the very last
          ring of the glow survived the crop as a faint smudge under the content.
          At 22 the glow ends exactly at the crop line. */}
      <circle cx="320" cy="38" r="22" fill={`url(#${sunId})`} />

      {/* Distant ridge — very faint sage */}
      <polygon
        points="0,160 60,110 110,130 170,90 220,118 270,80 320,105 370,78 420,108 470,88 530,115 580,95 640,120 640,160"
        fill={ridge}
        opacity="0.07"
      />

      {/* Mid ridge — sage */}
      <polygon
        points="0,160 40,130 90,150 150,108 200,132 255,95 310,118 340,88 390,112 440,92 495,118 550,98 610,125 640,105 640,160"
        fill={ridge}
        opacity="0.10"
      />

      {/* Foreground ridge — cream */}
      <polygon
        points="0,160 30,148 80,138 130,155 185,122 230,145 270,115 295,135 320,108 350,130 390,118 430,140 475,125 520,148 565,130 610,150 640,138 640,160"
        fill={crest}
        opacity="0.08"
      />

      {/* Summit sparkle at the peak */}
      <circle cx="320" cy="108" r="2.5" fill={sun} opacity="0.6" />
    </svg>
  )
}
