import { supabase } from '../lib/supabase'
import { flushNotifications } from './notify'

/**
 * Admin actions.
 *
 * Every one of these goes through the ordinary anon-key client and is authorised
 * by RLS via is_admin(). There is deliberately no privileged endpoint and no
 * service_role key in the browser: the admin plays in this league and competes
 * for the pot, so the same policies that stop anyone else reading picks before
 * kickoff should apply to them too.
 */

function fail(error, what) {
  if (!error) return null
  if (/Admins only/i.test(error.message)) return new Error('That is an admin-only action.')
  if (/only admin left/i.test(error.message)) return new Error('That is the only admin left.')
  if (/permission denied|row-level security/i.test(error.message)) {
    return new Error('You do not have permission for that.')
  }
  return new Error(error.message || `Could not ${what}.`)
}

export async function amIAdmin() {
  const { data, error } = await supabase.rpc('is_admin')
  if (error) return false
  return data === true
}

/**
 * Everyone in the game, whether or not they have joined the league yet.
 *
 * This used to start FROM league_entries, which meant it could only show people
 * who had already joined — and behind the payment gate that was nobody. A new
 * signup has a `players` row and no entry, so it was invisible, so there was no
 * row to tick paid, so it could never become visible. admin_roster() left-joins
 * the entry instead, so a signup appears the moment it exists.
 */
export async function roster(leagueId) {
  const { data, error } = await supabase.rpc('admin_roster', { p_league_id: leagueId })
  if (error) throw fail(error, 'load players')
  return (data ?? []).map(r => ({
    playerId: r.player_id,
    username: r.username ?? '—',
    fullName: r.full_name ?? '',
    isAdmin:  r.is_admin === true,
    entryId:  r.entry_id,
    joined:   r.joined === true,
    paid:     r.paid === true,
    joinedAt: r.joined_at,
    createdAt: r.created_at,
    picksMade: r.picks_made ?? 0,
    points:    r.points ?? 0,
    pendingDeleteAt: r.pending_delete_at,
  }))
}

/**
 * Mark somebody paid, creating their league entry if they do not have one.
 *
 * The old version ran `update league_entries ... where id = entryId` from the
 * client. When the player had never joined there was no row and no entryId, so
 * the update matched nothing — and PostgREST reports zero rows updated as
 * success. The tick appeared to work and changed nothing.
 */
export async function setPaid(playerId, leagueId, paid) {
  const { error } = await supabase.rpc('admin_set_paid', {
    p_player_id: playerId, p_league_id: leagueId, p_paid: paid,
  })
  if (error) throw fail(error, 'update payment')
  if (paid) flushNotifications()
}

// ── removal, in two steps ────────────────────────────────────────────────────
//
// Purging a player deletes their login, their picks and their chips, and
// Postgres has no undo. So marking is separate from purging: a marked player
// vanishes from the leaderboard and cannot sign in, but every row survives
// until the second, explicit action.

export async function markForDeletion(playerId) {
  const { data, error } = await supabase.rpc('admin_mark_for_deletion', { p_player_id: playerId })
  if (error) throw fail(error, 'remove that player')
  return data
}

export async function cancelDeletion(playerId) {
  const { error } = await supabase.rpc('admin_cancel_deletion', { p_player_id: playerId })
  if (error) throw fail(error, 'restore that player')
}

/** Final. Refused by the database unless the player was marked first. */
export async function purgePlayer(playerId) {
  const { data, error } = await supabase.rpc('admin_purge_player', { p_player_id: playerId })
  if (error) throw fail(error, 'delete that player')
  return data
}

/**
 * Reset somebody's PIN and get the new one back, once.
 *
 * Goes through /api/admin-reset-pin rather than the database: the PIN is the
 * account's Supabase Auth password, and changing another user's password needs
 * the service role key, which cannot be in the browser. The endpoint generates
 * the PIN — the admin does not choose it — and returns it a single time. It is
 * stored nowhere, so if the admin loses it before passing it on, the only way
 * forward is another reset.
 */
export async function resetPin(playerId) {
  const { data: sess } = await supabase.auth.getSession()
  const token = sess?.session?.access_token
  if (!token) throw new Error('Your session expired — sign in again.')

  const res = await fetch('/api/admin-reset-pin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ playerId }),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error ?? 'Could not reset that PIN.')
  return json   // { username, pin }
}

export async function setAdmin(playerId, isAdmin) {
  const { error } = await supabase.rpc('admin_set_admin', {
    p_player_id: playerId, p_is_admin: isAdmin,
  })
  if (error) throw fail(error, 'change admin status')
}

export async function setEntryFee(leagueId, fee) {
  const n = Number(fee)
  if (!Number.isInteger(n) || n < 0) throw new Error('Entry fee must be a whole number of rupees.')
  const { error } = await supabase.from('leagues').update({ entry_fee: n }).eq('id', leagueId)
  if (error) throw fail(error, 'set the entry fee')
}

export async function setLeagueStatus(leagueId, status) {
  const { error } = await supabase.from('leagues').update({ status }).eq('id', leagueId)
  if (error) throw fail(error, 'set the league status')
}

/**
 * Correct a result by hand. The next recalculate_scores() picks it up — there is
 * no "did anything change" gate to fight, which is why this needs no companion
 * force-rescore endpoint the way the World Cup build did.
 */
export async function correctScore(matchId, homeScore, awayScore) {
  const h = homeScore === '' ? null : Number(homeScore)
  const a = awayScore === '' ? null : Number(awayScore)
  if (h !== null && (!Number.isInteger(h) || h < 0)) throw new Error('Scores must be whole numbers.')
  if (a !== null && (!Number.isInteger(a) || a < 0)) throw new Error('Scores must be whole numbers.')
  const { error } = await supabase
    .from('matches')
    .update({ home_score: h, away_score: a, status: h === null ? 'scheduled' : 'finished' })
    .eq('id', matchId)
  if (error) throw fail(error, 'correct the score')
}

/**
 * Re-home a match into a different gameweek, and pin it there.
 *
 * The lever for "the league rearranged this fixture into another week".
 * Pinning matters: without it the next sync — fifteen minutes later — would
 * read the feed's original matchday and drag the match straight back, so the
 * correction would look like it silently failed.
 *
 * Predictions travel with the match; a scoreline guess is still a scoreline
 * guess. Chips do not, because a joker is a per-gameweek resource — carrying it
 * across would either hand the player two jokers in the new week or leave the
 * old week without one. The count that was dropped comes back in the result.
 */
export async function moveMatch(matchId, gameweek) {
  const { data, error } = await supabase.rpc('admin_move_match', {
    p_match_id: matchId, p_gameweek: Number(gameweek),
  })
  if (error) throw fail(error, 'move that match')
  return data
}

/** Hand a pinned match back to the feed. */
export async function unpinMatch(matchId) {
  const { error } = await supabase.rpc('admin_unpin_match', { p_match_id: matchId })
  if (error) throw fail(error, 'unpin that match')
}

export async function rescore(leagueId) {
  const { data, error } = await supabase.rpc('admin_rescore', { p_league_id: leagueId })
  if (error) throw fail(error, 'rescore')
  return data
}

export async function publishPicks() {
  const { data, error } = await supabase.rpc('admin_publish_picks')
  if (error) throw fail(error, 'publish pick sheets')
  return data
}

/** Who still owes picks, per gameweek. Counts only — never scorelines. */
export async function getPickStatus(leagueId, gameweek) {
  let q = supabase.from('pick_status')
    .select('gameweek, player_id, username, matches, picks_made, picks_left')
    .eq('league_id', leagueId)
  if (gameweek != null) q = q.eq('gameweek', gameweek)
  const { data, error } = await q.order('picks_left', { ascending: false })
  if (error) throw fail(error, 'load pick status')
  return data ?? []
}

export async function getPayouts(leagueId) {
  const { data, error } = await supabase.rpc('league_payouts', { p_league_id: leagueId })
  if (error) throw fail(error, 'work out payouts')
  return data ?? []
}
