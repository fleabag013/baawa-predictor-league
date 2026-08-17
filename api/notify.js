/**
 * Vercel serverless function — flush pending Telegram announcements.
 *
 *   browser (just signed up / just marked someone paid)  ->  POST /api/notify
 *   /api/sync every 15 minutes                           ->  same code path
 *
 * ── Why this endpoint takes no input ────────────────────────────────────────
 *
 * The request body is ignored entirely. Every word of every message is built
 * from rows the database claimed, so a caller cannot choose who gets announced,
 * what the message says, or how much money it claims is in the pot. The most a
 * malicious caller can do is ask the queue to be flushed slightly earlier than
 * the cron would have flushed it anyway.
 *
 * That property is what makes the auth check cheap: a valid Supabase session is
 * required only to keep anonymous traffic off it, not to establish trust in
 * anything the caller said.
 *
 * ── Why it is safe to call twice ────────────────────────────────────────────
 *
 * claim_announcements() marks and returns in one statement, so if the browser
 * and the cron race, one of them gets the rows and the other gets an empty list.
 * Nobody is announced twice.
 */

import { createClient } from '@supabase/supabase-js'
import { sendAnnouncements, telegramConfigured } from './_telegram.js'

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'POST only' })
  }

  const url     = process.env.SUPABASE_URL
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !service) {
    console.error('[notify] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing')
    return res.status(500).json({ error: 'server not configured' })
  }

  // Require a real signed-in user. getUser() validates the JWT against Supabase
  // rather than trusting its contents, so a forged token fails here.
  const token = (req.headers.authorization ?? '').replace(/^Bearer /i, '')
  if (!token) return res.status(401).json({ error: 'unauthorized' })

  const supabase = createClient(url, service, { auth: { persistSession: false } })

  const { data: userData, error: userErr } = await supabase.auth.getUser(token)
  if (userErr || !userData?.user) {
    return res.status(401).json({ error: 'unauthorized' })
  }

  // Nothing to do, and nothing to complain about: the app calls this on every
  // signup whether or not the admin has set the bot up.
  if (!telegramConfigured()) {
    return res.status(200).json({ ok: true, skipped: 'telegram not configured' })
  }

  const { data: claim, error } = await supabase.rpc('claim_announcements')
  if (error) {
    console.error('[notify] claim failed:', error.message)
    return res.status(500).json({ error: error.message })
  }

  const result = await sendAnnouncements(claim)
  return res.status(200).json({ ok: true, ...result })
}
