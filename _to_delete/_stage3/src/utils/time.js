// ── IST time utilities ────────────────────────────────────────────────────────
// All match times are stored in Firestore as UTC Timestamps.
// These helpers convert to IST (UTC+5:30) for display ONLY.
// Never store IST values — always store UTC and convert on the way out.

const DAYS   = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN',
                'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000  // UTC+5:30

/**
 * Convert a Firestore Timestamp, Date, or epoch ms to an IST Date object.
 * Use .getUTC*() methods on the returned object — the IST offset is baked in.
 */
export function toIST(utcDate) {
  const d = utcDate?.toDate ? utcDate.toDate()
          : typeof utcDate === 'number' ? new Date(utcDate)
          : new Date(utcDate)
  return new Date(d.getTime() + IST_OFFSET_MS)
}

/**
 * Format a Firestore Timestamp or Date as a kickoff time in IST.
 * Output: "FRI · 12 JUN · 12:30 AM IST"
 */
export function formatKickoffIST(ts) {
  if (!ts) return ''
  const ist  = toIST(ts)
  const day  = DAYS[ist.getUTCDay()]
  const date = ist.getUTCDate()
  const mon  = MONTHS[ist.getUTCMonth()]
  let   hr   = ist.getUTCHours()
  const min  = String(ist.getUTCMinutes()).padStart(2, '0')
  const ampm = hr >= 12 ? 'PM' : 'AM'
  hr = hr % 12 || 12
  return `${day} · ${date} ${mon} · ${hr}:${min} ${ampm} IST`
}

/**
 * Format a Firestore Timestamp or Date as a compact match-card kickoff time.
 * Output: "Jun 12 · 12:30 AM IST"  (month-first, used on MatchCard)
 */
export function formatKickoffShort(ts) {
  if (!ts) return ''
  const ist      = toIST(ts)
  const monTitle = MONTHS[ist.getUTCMonth()][0] + MONTHS[ist.getUTCMonth()].slice(1).toLowerCase()
  const date     = ist.getUTCDate()
  let   hr       = ist.getUTCHours()
  const min      = String(ist.getUTCMinutes()).padStart(2, '0')
  const ampm     = hr >= 12 ? 'PM' : 'AM'
  hr = hr % 12 || 12
  return `${monTitle} ${date} · ${hr}:${min} ${ampm} IST`
}

/**
 * Format an epoch ms or Date as a short IST date+time label.
 * Output: "12 Jun · 12:30 AM IST"
 */
export function formatDatetimeIST(ts) {
  if (!ts) return ''
  const ist  = toIST(ts)
  const date = ist.getUTCDate()
  const mon  = MONTHS[ist.getUTCMonth()]
  mon.toLowerCase()   // eslint-disable-line no-unused-expressions
  const monTitle = mon[0] + mon.slice(1).toLowerCase()  // "Jun"
  let   hr   = ist.getUTCHours()
  const min  = String(ist.getUTCMinutes()).padStart(2, '0')
  const ampm = hr >= 12 ? 'PM' : 'AM'
  hr = hr % 12 || 12
  return `${date} ${monTitle} · ${hr}:${min} ${ampm} IST`
}

/**
 * Format a Firestore Timestamp, Date, or epoch ms as a time-only IST label.
 * Output: "2:32 PM IST"  (used for chat messages)
 */
export function formatTimeIST(ts) {
  if (!ts) return ''
  const ist  = toIST(ts)
  let   hr   = ist.getUTCHours()
  const min  = String(ist.getUTCMinutes()).padStart(2, '0')
  const ampm = hr >= 12 ? 'PM' : 'AM'
  hr = hr % 12 || 12
  return `${hr}:${min} ${ampm} IST`
}
