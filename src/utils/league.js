/**
 * How a league is named on screen. One place, so every page says the same
 * thing: "League 2 · Finding Feet", never "Finding Feet" on one screen and
 * "2. Finding Feet" on another.
 *
 * Takes the number and the name separately because the rows that carry them
 * disagree on column names — `leagues` has sequence/name, player_history has
 * sequence/league_name, past_picks has league_sequence/league_name.
 */
export function leagueTitle(sequence, name) {
  if (!name) return ''
  return sequence == null ? name : `League ${sequence} · ${name}`
}

// What each season is doing, in words a player would use. The database says
// 'complete'; nobody says "Early Doors · complete".
export const STATUS_LABEL = {
  complete: 'Completed',
  active:   'Live',
  open:     'Open for entries',
  upcoming: 'Upcoming',
  draft:    'Draft',
}
