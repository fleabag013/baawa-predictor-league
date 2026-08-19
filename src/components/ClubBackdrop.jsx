/**
 * The club's ground, behind a card.
 *
 * Two layers, both absolutely positioned behind the content:
 *
 *   the picture   anchored right and masked out towards the left, so the text
 *                 always lands on flat card colour rather than on a floodlight
 *   the scrim     the page background over the top, heaviest on the left
 *
 * Renders nothing without a URL, and the card then looks exactly as it did
 * before — a club with no artwork is not a broken card, which is what lets the
 * grounds arrive one at a time.
 *
 * The URL is validated in the database (safe_image_url, 0026) rather than here.
 * It ends up inside a CSS url(), and a check written in this file is one
 * refactor away from being lost.
 */
export default function ClubBackdrop({ url, credit, radius = 18 }) {
  if (!url) return null
  return (
    <>
      <div aria-hidden="true" style={{
        position: 'absolute', inset: 0, zIndex: 0, borderRadius: radius,
        backgroundImage: `url(${url})`,
        backgroundSize: 'cover', backgroundPosition: 'center right',
        opacity: 0.62,
        WebkitMaskImage: 'linear-gradient(100deg, transparent 2%, #000 58%)',
        maskImage: 'linear-gradient(100deg, transparent 2%, #000 58%)',
      }} />
      <div aria-hidden="true" style={{
        position: 'absolute', inset: 0, zIndex: 1, borderRadius: radius,
        background: 'linear-gradient(105deg, var(--bg) 0%, rgba(0,0,0,0) 100%)',
        opacity: 0.86,
      }} />
      {credit && (
        // Not decoration: CC BY and CC BY-SA require the photographer to be
        // named wherever the image appears. Small, but present.
        <div style={{
          position: 'absolute', right: 10, bottom: 6, zIndex: 3,
          fontSize: 8, letterSpacing: '.02em', color: 'var(--text-muted)',
          opacity: 0.55, maxWidth: '70%', textAlign: 'right',
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>{credit}</div>
      )}
    </>
  )
}
