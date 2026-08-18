/**
 * Telegram delivery. Server side only.
 *
 * Env (Vercel project settings — NO VITE_ prefix, ever):
 *   TELEGRAM_BOT_TOKEN   from BotFather
 *   TELEGRAM_CHAT_ID     the chat to post into
 *
 * A VITE_ prefix here would bundle the bot token into every browser that loads
 * the app, which is exactly what went wrong in the World Cup build. A leaked
 * bot token lets anyone post to the chat as the bot and read everything sent
 * to it. Keep both of these server-side.
 *
 * Everything below fails soft. A Telegram outage must never take the sync
 * endpoint down with it, and must never surface as an error during signup.
 */

const API = 'https://api.telegram.org'

export function telegramConfigured() {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID)
}

/** Send one message. Resolves true on delivery, false on any failure. */
export async function sendTelegram(text) {
  if (!telegramConfigured()) {
    console.warn('[telegram] not configured — TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID unset')
    return false
  }
  try {
    const res = await fetch(`${API}/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: process.env.TELEGRAM_CHAT_ID,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(8000),
    })
    if (!res.ok) {
      // Telegram puts the real reason in the body, not the status line.
      const body = await res.text().catch(() => '')
      console.warn(`[telegram] send failed ${res.status}: ${body.slice(0, 300)}`)
      return false
    }
    return true
  } catch (err) {
    console.warn('[telegram] send threw:', err.message)
    return false
  }
}

// ── message building ─────────────────────────────────────────────────────────

/** Telegram parses a subset of HTML, so anything from a user must be escaped. */
function esc(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function ist(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleString('en-IN', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
    hour12: false, timeZone: 'Asia/Kolkata',
  })
}

const inr = n => Number(n ?? 0).toLocaleString('en-IN')

function signupMessage(s, totalPlayers) {
  const name = s.full_name ? ` (${esc(s.full_name)})` : ''
  return `🆕 <b>${esc(s.username)}</b>${name} just signed up.\n`
       + `${ist(s.joined_at)} IST · ${totalPlayers} player${totalPlayers === 1 ? '' : 's'} total\n`
       + `Payment: pending — they cannot pick until you tick them paid.`
}

function paymentMessage(p) {
  return `✅ <b>${esc(p.username)}</b> marked paid — ${esc(p.league)}.\n`
       + `${p.paid_count} paid · pot ₹${inr(p.pot)} · prize money ₹${inr(p.prize_money)}`
}

function istFull(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleString('en-IN', {
    weekday: 'short', day: 'numeric', month: 'short',
    hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata',
  })
}

/**
 * A fixture has moved.
 *
 * Three different messages, because there are three different situations and
 * the first version of this sent the same one for all of them — "check whether
 * it belongs there" on ten confirmations in a row, which is how a useful alert
 * becomes something you swipe away.
 *
 *   gameweek changed   picks were cleared; this needs acting on
 *   out of step        the new date sits well outside the rest of its round
 *   otherwise          a time change inside the same weekend; nothing to do
 */
function scheduleMessage(s) {
  const lines = [
    `📅 <b>Fixture moved</b> — ${esc(s.match)}`,
    `${istFull(s.old_kickoff)}  →  <b>${istFull(s.new_kickoff)}</b> IST`,
  ]
  if (s.gameweek_changed) {
    lines.push(`Gameweek GW${s.old_gameweek} → <b>GW${s.new_gameweek}</b> (${esc(s.league)}).`)
    lines.push('Picks and chips on it were cleared — everyone picks it again.')
  } else if (s.outlier === true) {
    lines.push(`Still GW${s.new_gameweek} (${esc(s.league)}), but this date is well outside`)
    lines.push('the rest of that round — check whether it still belongs there.')
  } else {
    lines.push(`Still GW${s.new_gameweek} (${esc(s.league)}) — picks are unaffected.`)
  }
  return lines.join('\n')
}

/**
 * Several ordinary time changes in one go.
 *
 * The league sets the broadcast times for a whole round at once, so these
 * arrive ten at a time. Ten notifications saying nothing needs doing is worse
 * than one, and the one that DOES need doing is sent on its own regardless.
 */
function scheduleDigest(rows) {
  const gws = [...new Set(rows.map(r => `GW${r.new_gameweek}`))].join(', ')
  return [
    `📅 <b>${rows.length} kickoff times changed</b> — ${esc(gws)}`,
    ...rows.map(r => `• ${esc(r.match)} — <b>${istFull(r.new_kickoff)}</b>`),
    'Same gameweeks as before, so no picks were affected.',
  ].join('\n')
}

/** More than this many routine time changes at once and they get digested. */
const DIGEST_THRESHOLD = 3

/**
 * Send everything in a claim_announcements() result.
 *
 * Note the ordering: signups before payments. A player is almost always
 * announced as a signup before they are announced as paid, and if both land in
 * the same batch the chat should read in that order.
 *
 * Returns a small summary for the endpoint to include in its JSON response.
 */
export async function sendAnnouncements(claim) {
  const signups  = claim?.signups  ?? []
  const payments = claim?.payments ?? []
  const schedule = claim?.schedule ?? []
  if (!signups.length && !payments.length && !schedule.length) return { sent: 0, failed: 0 }

  let sent = 0, failed = 0
  for (const s of signups) {
    ;(await sendTelegram(signupMessage(s, claim.total_players)) ? sent++ : failed++)
  }
  for (const p of payments) {
    ;(await sendTelegram(paymentMessage(p)) ? sent++ : failed++)
  }
  // Anything that cleared picks, or landed somewhere odd, is its own message.
  // Routine time changes are digested once there are more than a few.
  const notable = schedule.filter(s => s.gameweek_changed || s.outlier === true)
  const routine = schedule.filter(s => !s.gameweek_changed && s.outlier !== true)

  for (const s of notable) {
    ;(await sendTelegram(scheduleMessage(s)) ? sent++ : failed++)
  }
  if (routine.length > DIGEST_THRESHOLD) {
    ;(await sendTelegram(scheduleDigest(routine)) ? sent++ : failed++)
  } else {
    for (const s of routine) {
      ;(await sendTelegram(scheduleMessage(s)) ? sent++ : failed++)
    }
  }
  // A claimed row is never re-claimed, so a failure here is a message the admin
  // will not get. Log loudly enough to find it in the Vercel logs afterwards.
  if (failed) console.error(`[telegram] ${failed} announcement(s) claimed but not delivered`)
  return { sent, failed }
}
