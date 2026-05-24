import {
  collection, query, orderBy, onSnapshot,
  doc, getDocs, setDoc, updateDoc, writeBatch,
  where, Timestamp, serverTimestamp,
} from 'firebase/firestore'
import { db } from '../firebase'
import { fetchFixtures, fetchResult, fetchTodayPLMatches } from './footballApi'

// ── Testing mode ──────────────────────────────────────────────────────────────
// true  → only show matches where isTest === true  (hides World Cup data)
// false → only show real matches (hides test data)
// ⚠️  Set to false before deployment.
export const TESTING_MODE = false

/**
 * Filters a matches array to only the set appropriate for the current mode.
 * TESTING_MODE=true  → isTest matches only
 * TESTING_MODE=false → non-test (WC) matches only
 */
export function filterMatchesByMode(matches) {
  return TESTING_MODE
    ? matches.filter(m => m.isTest === true)
    : matches.filter(m => !m.isTest)
}

// ── Firestore subscription ────────────────────────────────────────────────────

export function subscribeToMatches(callback) {
  const q = query(collection(db, 'matches'), orderBy('kickoff', 'asc'))
  return onSnapshot(q, snap => {
    callback(filterMatchesByMode(snap.docs.map(d => ({ id: d.id, ...d.data() }))))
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
  for (const round of ['R32', 'R16', 'QF', 'SF', '3RD', 'Final']) {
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

export const MATCHDAY_ORDER = ['MD1', 'MD2', 'MD3', 'R32', 'R16', 'QF', 'SF', '3RD', 'Final']

export const MATCHDAY_LABELS = {
  MD1:   'Matchday 1',
  MD2:   'Matchday 2',
  MD3:   'Matchday 3',
  R32:   'Round of 32',
  R16:   'Round of 16',
  QF:    'Quarter-Finals',
  SF:    'Semi-Finals',
  '3RD': '3rd Place Final',
  Final: 'Final',
}

// ── Status helpers ────────────────────────────────────────────────────────────
// football-data.org status strings

export function statusLabel(status) {
  const map = {
    SCHEDULED: 'Upcoming',
    TIMED:     'Upcoming',
    IN_PLAY:   'Live',
    PAUSED:    'Half Time',
    HALFTIME:  'Half Time',
    FINISHED:  'Full Time',
    POSTPONED: 'Postponed',
    CANCELLED: 'Cancelled',
    AWARDED:   'Awarded',
    SUSPENDED: 'Suspended',
  }
  return map[status] ?? status
}

export function isLive(status) {
  return ['IN_PLAY', 'PAUSED', 'HALFTIME'].includes(status)
}

export function isFinished(status) {
  return ['FINISHED', 'AWARDED'].includes(status)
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

// ── Stage → internal matchday mapping ────────────────────────────────────────
// Maps football-data.org stage + matchday fields to our internal values.

function mapStage(match) {
  const stage = match.stage

  if (stage === 'GROUP_STAGE') {
    const md = match.matchday
    if (md === 1) return { matchday: 'MD1', stage: 'group' }
    if (md === 2) return { matchday: 'MD2', stage: 'group' }
    if (md === 3) return { matchday: 'MD3', stage: 'group' }
    return { matchday: `MD${md}`, stage: 'group' }
  }

  const knockoutMap = {
    ROUND_OF_32:    { matchday: 'R32',   stage: 'knockout' }, // WC 2026 — 48 teams
    LAST_32:        { matchday: 'R32',   stage: 'knockout' }, // alternate label
    ROUND_OF_16:    { matchday: 'R16',   stage: 'knockout' },
    LAST_16:        { matchday: 'R16',   stage: 'knockout' }, // alternate label
    QUARTER_FINALS: { matchday: 'QF',    stage: 'knockout' },
    SEMI_FINALS:    { matchday: 'SF',    stage: 'knockout' },
    THIRD_PLACE:    { matchday: '3RD',   stage: 'knockout' },
    FINAL:          { matchday: 'Final', stage: 'knockout' },
  }

  return knockoutMap[stage] ?? { matchday: stage, stage: 'knockout' }
}

// Formats "GROUP_A" → "Group A" for display.
function formatGroup(group) {
  if (!group) return null
  // "GROUP_A" → "Group A"
  return group.replace(/^GROUP_/, 'Group ') || group
}

function matchToDoc(match) {
  const { matchday, stage } = mapStage(match)
  return {
    matchId:    match.id,
    home:       match.homeTeam.name,
    away:       match.awayTeam.name,
    homeLogo:   match.homeTeam.crest  ?? null,
    awayLogo:   match.awayTeam.crest  ?? null,
    group:      formatGroup(match.group),
    venue:      match.venue           ?? null,
    stage,
    matchday,
    kickoff:    Timestamp.fromDate(new Date(match.utcDate)),
    status:     match.status,
    homeScore:  match.score?.fullTime?.home  ?? null,
    awayScore:  match.score?.fullTime?.away  ?? null,
    lastSynced: serverTimestamp(),
  }
}

// ── Admin sync functions ──────────────────────────────────────────────────────
// Called ONLY from the admin panel — never on regular page loads.

/**
 * Fetches all World Cup 2026 matches from football-data.org and writes any
 * new ones to the `matches` collection. Already-synced matches are skipped.
 * Uses Firestore write batches (max 500 ops each) for speed.
 * Returns { added, total }.
 */
export async function syncFixtures() {
  const matches = await fetchFixtures()
  if (!matches.length) return { added: 0, total: 0 }

  // Use writeBatch for all 104 docs in a single atomic operation.
  // batch.set is idempotent — already-synced matches are simply overwritten.
  // Firestore batch limit is 500 writes, so one batch covers all WC 2026 matches.
  // This avoids the need for a getDocs pre-read (which hangs on some browsers
  // due to gRPC-web Listen channel conflicts with concurrent subscriptions).
  const BATCH_SIZE = 500
  for (let i = 0; i < matches.length; i += BATCH_SIZE) {
    const batch = writeBatch(db)
    for (const match of matches.slice(i, i + BATCH_SIZE)) {
      batch.set(doc(db, 'matches', String(match.id)), matchToDoc(match))
    }
    await batch.commit()
  }

  // Update the cache document for last-sync info in the admin panel
  await setDoc(doc(db, 'cache', 'fixtures_2026'), {
    count:       matches.length,
    added:       matches.length,
    lastFetched: serverTimestamp(),
  })

  return { added: matches.length, total: matches.length }
}

/**
 * Checks all matches whose kickoff + 105 min has passed and that aren't
 * yet marked as finished. Fetches the current result for each and updates
 * the Firestore doc.
 * Returns { updated, checked }.
 */
export async function syncResults() {
  const cutoffMs = Date.now() - 105 * 60 * 1000
  const snap     = await getDocs(collection(db, 'matches'))

  const toUpdate = snap.docs.filter(d => {
    const data      = d.data()
    const kickoffMs = data.kickoff?.toMillis?.() ?? 0
    return kickoffMs < cutoffMs && !isFinished(data.status)
  })

  let updated = 0
  for (const d of toUpdate) {
    const data  = d.data()
    const match = await fetchResult(data.matchId)
    if (!match) continue
    await updateDoc(doc(db, 'matches', d.id), {
      status:     match.status,
      homeScore:  match.score?.fullTime?.home ?? null,
      awayScore:  match.score?.fullTime?.away ?? null,
      lastSynced: serverTimestamp(),
    })
    updated++
  }

  // Update results cache doc
  await setDoc(doc(db, 'cache', 'results_2026'), {
    lastFetched: serverTimestamp(),
    updated,
    checked:     toUpdate.length,
  }, { merge: true })

  return { updated, checked: toUpdate.length }
}

// ── One-time Firestore query helpers ─────────────────────────────────────────

/** Returns all group-stage matches for a given matchday (MD1 | MD2 | MD3). */
export async function getMatchesByMatchday(matchday) {
  const q    = query(
    collection(db, 'matches'),
    where('matchday', '==', matchday),
    orderBy('kickoff', 'asc'),
  )
  const snap = await getDocs(q)
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
}

/** Returns all matches for a given stage ('group' | 'knockout'). */
export async function getMatchesByStage(stage) {
  const q    = query(
    collection(db, 'matches'),
    where('stage', '==', stage),
    orderBy('kickoff', 'asc'),
  )
  const snap = await getDocs(q)
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
}

/**
 * Manually overrides the result of a match in Firestore.
 * Used by the admin when API data is wrong or delayed.
 */
export async function updateMatchResult(matchId, homeScore, awayScore) {
  await updateDoc(doc(db, 'matches', matchId), {
    homeScore,
    awayScore,
    status:     'FINISHED',
    lastSynced: serverTimestamp(),
  })
}

// ── Test-data helpers (admin testing only) ────────────────────────────────────

/**
 * Fetches today's Premier League fixtures and writes them to Firestore as
 * test data under matchday MD1, stage 'group'.
 *
 * Key differences from real sync:
 *  - Doc IDs prefixed with "test_" so they never collide with WC match IDs.
 *  - Kickoff set to now + 2 hours so the 60-minute prediction lock is clear.
 *  - isTest: true so they can be bulk-deleted by removeTestMatches().
 *
 * Returns { added }.
 */
export async function syncTestMatches() {
  const matches = await fetchTodayPLMatches()
  if (!matches.length) return { added: 0 }

  // Kickoff = now + 2 hours (bypasses the 60-min lock window)
  const testKickoff = Timestamp.fromDate(new Date(Date.now() + 2 * 60 * 60 * 1000))

  const batch = writeBatch(db)
  for (const match of matches) {
    batch.set(doc(db, 'matches', `test_${match.id}`), {
      matchId:    match.id,
      home:       match.homeTeam.name,
      away:       match.awayTeam.name,
      homeLogo:   match.homeTeam.crest  ?? null,
      awayLogo:   match.awayTeam.crest  ?? null,
      group:      null,
      venue:      match.venue           ?? null,
      stage:      'group',
      matchday:   'MD1',
      kickoff:    testKickoff,
      status:     'SCHEDULED',
      homeScore:  null,
      awayScore:  null,
      isTest:     true,
      lastSynced: serverTimestamp(),
    })
  }
  await batch.commit()

  return { added: matches.length }
}

/**
 * Deletes every document in the matches collection that has isTest: true.
 * Returns { removed }.
 */
export async function removeTestMatches() {
  const snap = await getDocs(
    query(collection(db, 'matches'), where('isTest', '==', true))
  )
  if (snap.empty) return { removed: 0 }

  const batch = writeBatch(db)
  snap.docs.forEach(d => batch.delete(d.ref))
  await batch.commit()

  return { removed: snap.size }
}
