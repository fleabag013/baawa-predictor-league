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

export async function listEntries(leagueId) {
  const { data, error } = await supabase
    .from('league_entries')
    .select('id, player_id, paid, joined_at, players(username, full_name, is_admin)')
    .eq('league_id', leagueId)
    .order('joined_at')
  if (error) throw fail(error, 'load players')
  return (data ?? []).map(e => ({
    entryId: e.id, playerId: e.player_id, paid: e.paid, joinedAt: e.joined_at,
    username: e.players?.username ?? '—',
    fullName: e.players?.full_name ?? '',
    isAdmin:  e.players?.is_admin === true,
  }))
}

export async function setPaid(entryId, paid) {
  const { error } = await supabase.from('league_entries').update({ paid }).eq('id', entryId)
  if (error) throw fail(error, 'update payment')
  // Only a payment is worth announcing. Un-ticking somebody is a correction,
  // and the database will not re-announce them when they are ticked again —
  // paid_announced_at is already set from the first time.
  if (paid) flushNotifications()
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
