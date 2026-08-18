/**
 * Decimal bookmaker prices → the chance the market gives each result.
 *
 * The three prices a bookmaker posts do not describe a probability
 * distribution. 1/price summed across home, draw and away comes to something
 * like 105% — the extra five points are the margin, which is how the book makes
 * money. Dividing each by the total takes it back out, proportionally. That
 * last word is an assumption (real margin sits heavier on the outsider) but it
 * is the standard one, and the honest alternative is not showing a number.
 *
 * Returns whole percentages that sum to exactly 100, because three numbers
 * under a bar that add up to 99 look like a bug to everyone who notices.
 */
export function impliedPercents(home, draw, away) {
  const xs = [Number(home), Number(draw), Number(away)]
  if (xs.some(x => !Number.isFinite(x) || x <= 1)) return null

  const inv   = xs.map(x => 1 / x)
  const total = inv.reduce((a, b) => a + b, 0)
  if (!(total > 0)) return null

  const raw    = inv.map(x => (x / total) * 100)
  const floors = raw.map(Math.floor)
  const short  = 100 - floors.reduce((a, b) => a + b, 0)

  // Largest-remainder: hand the leftover points to whichever numbers were
  // rounded down hardest, so the ordering of the three can never be inverted
  // by the rounding itself.
  const order = raw
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac)

  const out = [...floors]
  for (let k = 0; k < short; k++) out[order[k].i] += 1

  return { home: out[0], draw: out[1], away: out[2] }
}

/** "2 hours ago" — coarse on purpose; nobody needs the minute a price landed. */
export function oddsAge(iso, now = Date.now()) {
  if (!iso) return ''
  const mins = Math.floor((now - new Date(iso).getTime()) / 60000)
  if (!Number.isFinite(mins) || mins < 0) return ''
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}
