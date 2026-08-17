/**
 * Which gameweek is "now".
 *
 * This lived as a private function inside Predictions.jsx, and the admin panel
 * needed the same answer. Copying it would have been the same mistake the World
 * Cup build made with its '3RD' / 'Final' round labels: two definitions of one
 * fact, agreeing right up until somebody edited one of them. It is one function
 * in one place, imported twice.
 *
 * The rule: the LOWEST gameweek that still has a match nobody can be too late
 * for. Not the highest — an earlier draft used Math.max as its fallback and
 * landed on GW5 on day one, showing an empty screen for fixtures a month away.
 * Once every match in a league has locked there is nothing left to pick, so it
 * falls back to the lowest gameweek present rather than inventing one.
 */
export function pickActiveGameweek(matches, now = Date.now()) {
  if (!matches?.length) return null

  const unlocked = matches.filter(m => {
    const t = new Date(m.lock_at ?? m.kickoff).getTime()
    return Number.isFinite(t) && t > now
  })

  const source = unlocked.length ? unlocked : matches
  const lowest = source.reduce(
    (min, m) => (Number.isFinite(m.gameweek) ? Math.min(min, m.gameweek) : min),
    Infinity
  )
  return Number.isFinite(lowest) ? lowest : null
}

/**
 * When the given gameweek closes: the earliest lock of any match in it.
 *
 * A gameweek's matches are spread over a weekend, so there is no single
 * deadline — but the first one is the one that matters, because it is the point
 * after which a player can no longer complete the full set.
 */
export function gameweekLocksAt(matches, gameweek) {
  const times = (matches ?? [])
    .filter(m => m.gameweek === gameweek)
    .map(m => new Date(m.lock_at ?? m.kickoff).getTime())
    .filter(Number.isFinite)
  return times.length ? new Date(Math.min(...times)) : null
}
