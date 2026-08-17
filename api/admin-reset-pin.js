/**
 * Vercel serverless function — reset a player's PIN.
 *
 *   admin panel  ->  POST /api/admin-reset-pin   { playerId }
 *
 * ── Why this cannot be done from the browser ────────────────────────────────
 *
 * The PIN is the account's Supabase Auth password. A player can change their
 * own with supabase.auth.updateUser() because they are authenticated as
 * themselves, but changing SOMEBODY ELSE's password is an admin-API call and
 * needs the service role key — which must never reach a browser. Hence an
 * endpoint.
 *
 * The tempting shortcut is a SECURITY DEFINER function writing
 * auth.users.encrypted_password with pgcrypto's crypt(). It works today. It
 * also hardcodes an assumption about how Supabase hashes passwords into our
 * schema, and the failure mode when that assumption expires is not an error —
 * it is a player who can no longer log in and no way to tell why. The supported
 * API is worth the extra file.
 *
 * ── Why the new PIN is generated here ───────────────────────────────────────
 *
 * The admin does not choose it. Left to choose, every reset in a hundred-player
 * league becomes 123456, and the admin ends up knowing a PIN the player never
 * changes. Six random digits from crypto.randomInt — not Math.random, which is
 * not a source anything credential-shaped should come from — returned once, in
 * the response, and stored nowhere.
 */

import { createClient } from '@supabase/supabase-js'
import { randomInt } from 'node:crypto'

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'POST only' })
  }

  const url     = process.env.SUPABASE_URL
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !service) {
    console.error('[reset-pin] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing')
    return res.status(500).json({ error: 'server not configured' })
  }

  const token = (req.headers.authorization ?? '').replace(/^Bearer /i, '')
  if (!token) return res.status(401).json({ error: 'unauthorized' })

  const body = typeof req.body === 'string' ? safeParse(req.body) : (req.body ?? {})
  const playerId = body?.playerId
  if (!playerId || !/^[0-9a-f-]{36}$/i.test(playerId)) {
    return res.status(400).json({ error: 'playerId required' })
  }

  const supabase = createClient(url, service, { auth: { persistSession: false } })

  // Who is asking. getUser() validates the token against Supabase rather than
  // decoding it, so a forged JWT dies here.
  const { data: userData, error: userErr } = await supabase.auth.getUser(token)
  const callerId = userData?.user?.id
  if (userErr || !callerId) return res.status(401).json({ error: 'unauthorized' })

  // Is the caller an admin? Read it with the service role — asking the client to
  // assert its own adminness would be asking the wrong party.
  const { data: caller, error: callerErr } = await supabase
    .from('players').select('is_admin').eq('id', callerId).maybeSingle()
  if (callerErr) {
    console.error('[reset-pin] caller lookup failed:', callerErr.message)
    return res.status(500).json({ error: 'could not verify your account' })
  }
  if (caller?.is_admin !== true) {
    return res.status(403).json({ error: 'admins only' })
  }

  const { data: target, error: targetErr } = await supabase
    .from('players').select('username, is_admin').eq('id', playerId).maybeSingle()
  if (targetErr) {
    console.error('[reset-pin] target lookup failed:', targetErr.message)
    return res.status(500).json({ error: 'could not find that player' })
  }
  if (!target) return res.status(404).json({ error: 'no such player' })

  // One admin must not be able to reset another admin's PIN. Whoever does that
  // can then sign in as them, and an admin controls the pot, the payment ticks
  // and who else is an admin. A locked-out admin is not stranded — the account
  // owner can set a password directly in the Supabase dashboard — so refusing
  // costs an inconvenience and buys away a takeover.
  if (target.is_admin === true && playerId !== callerId) {
    return res.status(403).json({
      error: `${target.username} is an admin. Demote them first, or reset it from the Supabase dashboard.`,
    })
  }

  const pin = String(randomInt(0, 1_000_000)).padStart(6, '0')

  const { error: updateErr } = await supabase.auth.admin.updateUserById(playerId, { password: pin })
  if (updateErr) {
    console.error('[reset-pin] update failed:', updateErr.message)
    return res.status(500).json({ error: updateErr.message })
  }

  // Deliberately logs WHO and WHEN, never the PIN. A reset is the one action in
  // this app that hands one player access to another's account, so it should be
  // findable in the logs afterwards.
  console.log(`[reset-pin] ${target.username} reset by ${callerId}`)

  return res.status(200).json({ ok: true, username: target.username, pin })
}

function safeParse(s) {
  try { return JSON.parse(s) } catch { return {} }
}
