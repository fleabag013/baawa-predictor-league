/**
 * Vercel serverless function — Supabase keep-alive.
 *
 *   cron-job.org  ->  GET /api/keepalive   (daily)
 *
 * A free Supabase project pauses after 7 consecutive days without database
 * activity, and a paused project needs a manual restore — the first player back
 * after a break would hit a dead backend.
 *
 * This matters more than it looks. The gaps between leagues run up to 21 days
 * (20 Mar - 10 Apr 2027), and there are no bonus rounds during breaks generating
 * organic traffic. This ping is the ONLY thing keeping the project alive across
 * a break, so turn on cron-job.org's failure notifications: a silently dead cron
 * is indistinguishable from a working one until the league restarts and nothing
 * loads.
 *
 * ping() performs a WRITE, not a read, so it counts as activity under any
 * definition of the term.
 */

import { createClient } from '@supabase/supabase-js'

export default async function handler(req, res) {
  const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false } }
  )

  const { data, error } = await supabase.rpc('ping')

  if (error) {
    console.error('[keepalive] failed:', error.message)
    // Non-200 so cron-job.org's failure alerting actually fires.
    return res.status(500).json({ ok: false, error: error.message })
  }

  console.log('[keepalive] ok', data)
  return res.status(200).json({ ok: true, pingedAt: data })
}
