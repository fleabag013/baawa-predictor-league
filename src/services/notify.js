import { supabase } from '../lib/supabase'

/**
 * Nudge the server to flush pending Telegram announcements.
 *
 * ── What this deliberately does NOT do ──────────────────────────────────────
 *
 * It sends no message, no username, no amount — no body at all. The World Cup
 * app built the Telegram text in the browser and posted it straight to
 * api.telegram.org with the bot token bundled into the JavaScript. That meant
 * two things: the token was readable by anyone who opened devtools, and the
 * message content was whatever the client chose to say.
 *
 * Here the browser's entire contribution is the word "now". What gets said is
 * built on the server from rows the database claimed.
 *
 * ── Why it never throws ─────────────────────────────────────────────────────
 *
 * This is called immediately after signup and after marking somebody paid.
 * Neither of those should fail because a notification did. If this call is lost
 * the 15-minute sync picks the announcement up instead, so the worst case is a
 * late message, not a missing one.
 */
export function flushNotifications() {
  // Deliberately not awaited by callers; swallow everything.
  ;(async () => {
    try {
      const { data } = await supabase.auth.getSession()
      const token = data?.session?.access_token
      if (!token) return   // signed out — the cron will catch it

      await fetch('/api/notify', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        keepalive: true,   // survives the navigation away from /signup
      })
    } catch {
      // The cron is the safety net. Nothing to report and nothing to retry.
    }
  })()
}
