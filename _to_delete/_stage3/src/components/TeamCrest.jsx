import { useState } from 'react'

/**
 * A club crest. The World Cup version looked flags up through services/squads
 * because national teams needed a lookup table; football-data.org gives a crest
 * URL directly on each team, so `matches.home_logo` / `away_logo` is all we need.
 * Falls back to the club's initials if the image fails.
 */
export default function TeamCrest({ src, alt, size = 32 }) {
  const [failed, setFailed] = useState(false)

  if (!src || failed) {
    const initials = (alt ?? '?')
      .split(/\s+/).map(w => w[0]).join('').slice(0, 3).toUpperCase()
    return (
      <div aria-label={alt} style={{
        width: size, height: size, borderRadius: '50%',
        background: 'var(--card-hover)', border: '1px solid var(--border)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: size * 0.34, fontWeight: 700, color: 'var(--text-muted)',
        fontFamily: 'var(--font-mono)', flexShrink: 0,
      }}>{initials}</div>
    )
  }

  return (
    <img src={src} alt={alt} width={size} height={size} loading="lazy"
      onError={() => setFailed(true)}
      style={{ width: size, height: size, objectFit: 'contain', flexShrink: 0 }} />
  )
}
