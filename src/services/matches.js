import { collection, query, orderBy, onSnapshot } from 'firebase/firestore'
import { db } from '../firebase'

// ── Firestore subscription ────────────────────────────────────────────────────

export function subscribeToMatches(callback) {
  const q = query(collection(db, 'matches'), orderBy('kickoff', 'asc'))
  return onSnapshot(q, snap => {
    callback(snap.docs.map(d => ({ id: d.id, ...d.data() })))
  })
}

// ── Matchday window logic ─────────────────────────────────────────────────────
// Returns the matchday string that is currently open for predictions.
// Group stage: MD1 → MD2 opens when last MD1 kicks off → MD3 same logic.
// Knockout: each round opens when its match data appears in Firestore.

export function getActiveMatchday(matches) {
  if (!matches.length) return null
  const now = Date.now()

  function lastKickoff(ms) {
    return Math.max(...ms.map(m => m.kickoff.toMillis()))
  }

  function byMd(md) {
    return matches.filter(m => m.matchday === md)
  }

  // Group stage
  const md1 = byMd('MD1')
  if (md1.length === 0) return null
  if (now < lastKickoff(md1)) return 'MD1'

  const md2 = byMd('MD2')
  if (md2.length === 0) return 'MD1'
  if (now < lastKickoff(md2)) return 'MD2'

  const md3 = byMd('MD3')
  if (md3.length === 0) return 'MD2'
  if (now < lastKickoff(md3)) return 'MD3'

  // Knockout — return first round that still has future matches
  for (const round of ['R16', 'QF', 'SF', '3RD', 'Final']) {
    const ms = byMd(round)
    if (ms.length > 0 && now < lastKickoff(ms)) return round
  }

  return 'Final' // tournament ended
}

// ── Grouping helpers ──────────────────────────────────────────────────────────

export function groupByMatchday(matches) {
  const groups = {}
  for (const m of matches) {
    if (!groups[m.matchday]) groups[m.matchday] = []
    groups[m.matchday].push(m)
  }
  return groups
}

export const MATCHDAY_ORDER = ['MD1', 'MD2', 'MD3', 'R16', 'QF', 'SF', '3RD', 'Final']

export const MATCHDAY_LABELS = {
  MD1:   'Matchday 1',
  MD2:   'Matchday 2',
  MD3:   'Matchday 3',
  R16:   'Round of 16',
  QF:    'Quarter-Finals',
  SF:    'Semi-Finals',
  '3RD': '3rd Place Final',
  Final: 'Final',
}

// ── Status helpers ────────────────────────────────────────────────────────────

export function statusLabel(status) {
  const map = {
    NS:   'Upcoming',
    '1H': 'Live',
    HT:   'Half Time',
    '2H': 'Live',
    ET:   'Extra Time',
    BT:   'Break',
    P:    'Penalties',
    FT:   'Full Time',
    AET:  'After Extra Time',
    PEN:  'Penalties',
    PST:  'Postponed',
    CANC: 'Cancelled',
    ABD:  'Abandoned',
    AWD:  'Awarded',
    WO:   'Walkover',
  }
  return map[status] ?? status
}

export function isLive(status) {
  return ['1H', '2H', 'ET', 'BT', 'P', 'HT'].includes(status)
}

export function isFinished(status) {
  return ['FT', 'AET', 'PEN', 'AWD', 'WO'].includes(status)
}

// ── Kickoff formatting ────────────────────────────────────────────────────────

export function formatKickoff(ts) {
  if (!ts) return ''
  const d = ts.toDate ? ts.toDate() : new Date(ts)
  return d.toLocaleString('en-IN', {
    weekday: 'short',
    month:   'short',
    day:     'numeric',
    hour:    '2-digit',
    minute:  '2-digit',
    timeZoneName: 'short',
  })
}
