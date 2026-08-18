import { supabase } from '../lib/supabase'

/**
 * The Sideline feed.
 *
 * The World Cup stored the whole chat in ONE Firestore document holding a
 * `messages` array, so every new message re-delivered the entire history to
 * every connected client and "load earlier" re-downloaded all of it to slice
 * client-side. This pages properly: newest N, then older on demand by id.
 *
 * Realtime works differently from onSnapshot and needs designing around rather
 * than discovering:
 *   * you get INSERT events, not a re-delivered result set — so fetch history
 *     once, then append
 *   * a dropped socket means missed events — so on reconnect, refetch anything
 *     newer than the newest id you hold rather than assuming continuity
 */

export const PAGE_SIZE = 30
export const REACTIONS = ['⚽', '💀', '😂', '🔥', '👏', '😤', '🫡']
export const MAX_LEN   = 200

const SELECT =
  'id, kind, author_id, author_name, author_club, author_crest, body, reaction, match_id, league_id, payload, created_at, deleted_at'

/** Newest first from the database; the caller reverses for display. */
export async function getRecent(limit = PAGE_SIZE) {
  const { data, error } = await supabase
    .from('sideline_feed').select(SELECT)
    .order('id', { ascending: false }).limit(limit)
  if (error) throw new Error(error.message)
  return (data ?? []).reverse()
}

export async function getOlderThan(id, limit = PAGE_SIZE) {
  const { data, error } = await supabase
    .from('sideline_feed').select(SELECT)
    .lt('id', id).order('id', { ascending: false }).limit(limit)
  if (error) throw new Error(error.message)
  return (data ?? []).reverse()
}

/** Gap recovery after a dropped socket. */
export async function getNewerThan(id) {
  const { data, error } = await supabase
    .from('sideline_feed').select(SELECT)
    .gt('id', id).order('id', { ascending: true }).limit(200)
  if (error) throw new Error(error.message)
  return data ?? []
}

function friendly(error) {
  const msg = error?.message ?? ''
  // The 3-second rate limit lives in an RLS policy, so tripping it surfaces as
  // a policy violation rather than a tidy error code.
  if (/row-level security/i.test(msg)) return new Error('Slow down a moment.')
  if (/sideline_body_len/i.test(msg))  return new Error(`Keep it under ${MAX_LEN} characters.`)
  if (/permission denied/i.test(msg))  return new Error('Something is misconfigured — tell the admin.')
  return new Error(msg || 'Could not send that.')
}

export async function sendMessage(playerId, body) {
  const text = body.trim()
  if (!text) return
  const { error } = await supabase.from('sideline_messages')
    .insert({ kind: 'chat', author_id: playerId, body: text.slice(0, MAX_LEN) })
  if (error) throw friendly(error)
}

export async function sendReaction(playerId, emoji) {
  const { error } = await supabase.from('sideline_messages')
    .insert({ kind: 'reaction', author_id: playerId, reaction: emoji })
  if (error) throw friendly(error)
}

/**
 * Subscribe to new messages.
 *
 * The realtime payload is the raw sideline_messages row, which has no
 * author_name — that comes from the sideline_feed view. Rather than join per
 * event, the caller re-reads anything newer than what it holds, which doubles
 * as gap recovery. Returns an unsubscribe function.
 */
export function subscribe(onChange) {
  const channel = supabase
    .channel('sideline')
    .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'sideline_messages' },
        () => onChange())
    .subscribe()
  return () => { supabase.removeChannel(channel) }
}
